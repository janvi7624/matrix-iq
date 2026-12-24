import { controlPlaneSequelize } from './controlPlane';
import { runUnscoped } from '../tenant/context';
import { connectTarget, safeMessage, testDatabaseTarget, type ClientFactory, type PgClient } from './connectionTest';
import { getDatabaseConfig, getDatabaseConfigRow, recordHealthCheck, toTarget, type DatabaseConfigView, type DatabaseTarget } from './databaseConfigStore';
import { InfraInputError, type DatabaseConfigInput } from './databaseConfigRules';
import { refreshRoutingSnapshot, retireOrgPool } from './databaseRouter';
import { schemaIsCurrent, EXPECTED_SCHEMA_VERSION } from './schemaVersion';
import { revokeSecret, storeLocalSecret, storeVaultSecret } from './secrets';

// "Change database URL" for an organization already served from its own
// database. The URL must reach the SAME data — a rotated password, a new host
// name, a pooler address — never another database: that would serve the
// organization from different (or empty) tables. Moving data elsewhere is the
// managed move, not this.
//
// Before anything is saved the new connection is tested (it must connect and
// its schema must be current) and its data compared with the current
// connection's: this organization's users, by count and a fingerprint of
// their ids. When the current connection no longer works (the old password was
// already rotated), the new one must at least hold this organization and its
// users. Only then is the configuration switched in one update, the old pool
// dropped and routing refreshed.

export interface DataFingerprint {
  orgExists: boolean;
  users: number;
  hash: string;
}

/** This organization's footprint in a database: does it exist, and which users. */
export async function fingerprint(client: Pick<PgClient, 'query'>, orgId: string): Promise<DataFingerprint> {
  const org = await client.query('SELECT 1 FROM organizations WHERE id = $1', [orgId]);
  const users = await client.query(
    `SELECT count(*)::int AS n, md5(COALESCE(string_agg(id::text, ',' ORDER BY id), '')) AS h FROM users WHERE organization_id = $1`,
    [orgId]
  );
  return { orgExists: org.rows.length > 0, users: Number(users.rows[0]?.n ?? 0), hash: String(users.rows[0]?.h ?? '') };
}

/**
 * Is `next` the same data as `current`? With no current fingerprint (old
 * connection unusable) the new database must hold the organization and at
 * least one of its users. Pure; exported for tests.
 */
export function sameData(current: DataFingerprint | null, next: DataFingerprint): string | null {
  if (!next.orgExists) return 'The new database does not contain this organization. Use the same database — only its address or password may change.';
  if (!current) return next.users > 0 ? null : 'The new database has no users of this organization. Use the same database — only its address or password may change.';
  if (current.users !== next.users || current.hash !== next.hash) {
    return `The new database holds different data (${next.users} user(s) of this organization; the current one has ${current.users}). Use the same database — only its address or password may change.`;
  }
  return null;
}

async function readFingerprint(target: DatabaseTarget, orgId: string, makeClient?: ClientFactory): Promise<DataFingerprint> {
  const secrets: (string | undefined)[] = [];
  let client: PgClient | null = null;
  try {
    client = await connectTarget(target, secrets, makeClient, (c) => {
      client = c;
    });
    return await fingerprint(client, orgId);
  } catch (err) {
    throw new Error(safeMessage(err, secrets));
  } finally {
    if (client) await (client as PgClient).end().catch(() => undefined);
  }
}

export async function changeActiveConnection(orgId: string, input: DatabaseConfigInput, by: string, makeClient?: ClientFactory): Promise<DatabaseConfigView> {
  if (input.mode !== 'dedicated' || !input.host || !input.databaseName || !input.username) {
    throw new InfraInputError('Enter the organization’s full database URL.');
  }
  const before = await getDatabaseConfigRow(orgId);
  const current = before && toTarget(before);
  if (!before || !current || before.status !== 'active') throw new InfraInputError('This organization is not served from its own database.');
  if (input.secret.kind !== 'vault' && input.secret.kind !== 'local') throw new InfraInputError('Enter the full URL, including the password.');

  const newRef =
    input.secret.kind === 'vault'
      ? await storeVaultSecret(orgId, 'database_password', input.secret.value, by)
      : await storeLocalSecret(orgId, 'database_password', input.secret.value, by);
  let saved = false;
  try {
    const candidate: DatabaseTarget = {
      ...current,
      host: input.host,
      port: input.port,
      database: input.databaseName,
      username: input.username,
      secretRef: newRef,
      caCertRef: input.caCertRef,
      tlsMode: input.tlsMode,
      allowPrivateNetwork: input.allowPrivateNetwork
    };

    const outcome = await testDatabaseTarget(candidate, makeClient);
    if (!outcome.ok) throw new InfraInputError(`The new connection failed: ${outcome.message} Nothing was changed.`);
    if (!schemaIsCurrent(outcome.schemaVersion)) {
      throw new InfraInputError(`The new database is not at this build’s schema (expected ${EXPECTED_SCHEMA_VERSION}, found ${outcome.schemaVersion ?? 'none'}). Nothing was changed.`);
    }

    const next = await readFingerprint(candidate, orgId, makeClient).catch((err) => {
      throw new InfraInputError(`The new database could not be checked: ${(err as Error).message} Nothing was changed.`);
    });
    const was = await readFingerprint(current, orgId, makeClient).catch(() => null);
    const problem = sameData(was, next);
    if (problem) throw new InfraInputError(`${problem} Nothing was changed.`);

    const [row] = (await runUnscoped(() => controlPlaneSequelize().query(
      `UPDATE organization_database_configs
          SET host = :host, port = :port, database_name = :databaseName, username = :username, secret_ref = :secretRef,
              tls_mode = :tlsMode, ca_cert_ref = :caCertRef, allow_private_network = :allowPrivateNetwork,
              schema_version = :schemaVersion, version = version + 1, updated_by = :by, updated_at = NOW()
        WHERE organization_id = :orgId AND version = :version AND status = 'active'
        RETURNING version`,
      {
        type: 'SELECT',
        replacements: {
          orgId,
          version: before.version,
          host: input.host,
          port: input.port,
          databaseName: input.databaseName,
          username: input.username,
          secretRef: newRef,
          tlsMode: input.tlsMode,
          caCertRef: input.caCertRef,
          allowPrivateNetwork: input.allowPrivateNetwork,
          schemaVersion: outcome.schemaVersion,
          by
        }
      }
    ))) as { version: number }[];
    if (!row) throw new InfraInputError('The database configuration changed meanwhile. Reload and try again.');
    saved = true;

    await recordHealthCheck(orgId, row.version, outcome, 'active', by).catch(() => undefined);
    retireOrgPool(orgId, 'connection changed');
    await refreshRoutingSnapshot().catch(() => undefined);
    if (before.secret_ref && before.secret_ref !== newRef) await revokeSecret(before.secret_ref, orgId).catch(() => undefined);
    return getDatabaseConfig(orgId);
  } finally {
    if (!saved) await revokeSecret(newRef, orgId).catch(() => undefined);
  }
}
