import { getDatabaseConfigRow, recordHealthCheck, toTarget, type CheckOutcome, type DatabaseTarget } from './databaseConfigStore';
import { statusAfterCheck, InfraInputError } from './databaseConfigRules';
import { resolveSecret, SecretUnavailableError } from './secrets';
import { checkTarget, localTargetsAllowed, TargetRefusedError } from './targetGuard';
import { schemaIsCurrent, EXPECTED_SCHEMA_VERSION } from './schemaVersion';
import { retireOrgPool } from './databaseRouter';

// "Test connection" for an organization's database configuration: one
// short-lived pg client (not a pool), to the address the SSRF guard checked,
// with the configured TLS mode. Reports the server version, whether the
// session is encrypted and the newest migration applied. Records the result;
// never activates anything. Messages never contain the password or a URL.

// eslint-disable-next-line @typescript-eslint/no-require-imports
const pg = require('pg');

export interface PgClient {
  connect(): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
  /** node-postgres: the socket this client talks over (a TLSSocket once TLS is up). */
  connection?: { stream?: { encrypted?: boolean } };
}

/**
 * Is THIS client's own connection encrypted? Read from the socket, not from
 * the server: behind a pooler (Supabase, PgBouncer, RDS Proxy) pg_stat_ssl
 * describes the pooler's link to Postgres, not ours, and says "not
 * encrypted" even when our connection is. null when the client does not say.
 * Pure; exported for tests.
 */
export function clientSocketEncrypted(client: Pick<PgClient, 'connection'>): boolean | null {
  const encrypted = client.connection?.stream?.encrypted;
  return typeof encrypted === 'boolean' ? encrypted : null;
}

export type ClientFactory = (config: Record<string, unknown>) => PgClient;
const defaultClient: ClientFactory = (config) => new pg.Client(config);

/**
 * A failure message that is safe to store and show: known errors as fixed
 * text; anything else with connection strings, key=value secrets and the
 * actual secret values (`secrets`) blanked out. Exported for the leak tests.
 */
export function safeMessage(err: unknown, secrets: (string | undefined | null)[] = []): string {
  if (err instanceof TargetRefusedError || err instanceof SecretUnavailableError) return err.message;
  const e = err as { code?: string; message?: string };
  const known: Record<string, string> = {
    '28P01': 'Password authentication failed.',
    '28000': 'The server refused this user (pg_hba / role).',
    '3D000': 'The database does not exist.',
    ECONNREFUSED: 'Connection refused.',
    ETIMEDOUT: 'Connection timed out.',
    ENOTFOUND: 'The host name could not be resolved.',
    DEPTH_ZERO_SELF_SIGNED_CERT: 'The server certificate is self-signed. Remove sslmode=verify-full from the URL (the connection stays encrypted), or provide its CA.',
    SELF_SIGNED_CERT_IN_CHAIN: 'The server certificate is signed by a private CA (common for managed databases). Remove sslmode=verify-full from the URL (the connection stays encrypted), or provide its CA.',
    ERR_TLS_CERT_ALTNAME_INVALID: 'The server certificate does not match the host name.'
  };
  if (e?.code && known[e.code]) return known[e.code];
  let text = String(e?.message || 'Connection failed.');
  // Defensive: never echo the secret itself, nor anything that looks like a
  // connection string or a password=… pair, whatever the driver put in.
  for (const secret of secrets) {
    if (secret && secret.length >= 4) text = text.split(secret).join('[redacted]');
  }
  return text
    .replace(/postgres(ql)?:\/\/\S+/gi, '[redacted]')
    .replace(/\b(password|passwd|pwd|secret|token|sslkey)\s*[=:]\s*("[^"]*"|'[^']*'|\S+)/gi, '$1=[redacted]')
    .slice(0, 300);
}

/**
 * One short-lived client to a target: the SSRF guard's pinned address, the
 * target's TLS mode, its secret resolved here. Each secret is pushed onto
 * `secrets` as soon as it is known, so a caller's safeMessage can blank it.
 * The caller ends the client (onCreated hands it over before connect).
 */
export async function connectTarget(
  target: DatabaseTarget,
  secrets: (string | undefined)[],
  makeClient: ClientFactory = defaultClient,
  onCreated?: (client: PgClient) => void
): Promise<PgClient> {
  const pinned = await checkTarget(target.host, target.port, { allowPrivateNetwork: target.allowPrivateNetwork, allowLocal: localTargetsAllowed() });
  const password = await resolveSecret(target.secretRef, target.orgId);
  secrets.push(password);
  const ca = target.caCertRef ? await resolveSecret(target.caCertRef, target.orgId) : undefined;
  const ssl =
    target.tlsMode === 'disable' ? false : target.tlsMode === 'require' ? { rejectUnauthorized: false } : { rejectUnauthorized: true, servername: target.host, ca };
  const client = makeClient({
    host: pinned.address,
    port: pinned.port,
    database: target.database,
    user: target.username,
    password,
    ssl,
    connectionTimeoutMillis: 10000,
    statement_timeout: 10000,
    application_name: 'matrixiq-connection-test'
  });
  onCreated?.(client);
  await client.connect();
  return client;
}

/** Connects once and inspects the server. Never throws: failures come back as ok=false. */
export async function testDatabaseTarget(target: DatabaseTarget, makeClient: ClientFactory = defaultClient): Promise<CheckOutcome> {
  const started = Date.now();
  let client: PgClient | null = null;
  const secrets: (string | undefined)[] = [];
  try {
    client = await connectTarget(target, secrets, makeClient, (c) => {
      client = c;
    });
    const version = await client.query('SELECT version() AS v');
    const serverSsl = await client.query('SELECT COALESCE((SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()), false) AS ssl');
    // Our own socket decides when it can tell; the server's view is the fallback.
    const tls = clientSocketEncrypted(client) ?? serverSsl.rows[0]?.ssl === true;
    let schemaVersion: string | null = null;
    try {
      const meta = await client.query('SELECT name FROM "SequelizeMeta" ORDER BY name DESC LIMIT 1');
      schemaVersion = (meta.rows[0]?.name as string | undefined) ?? null;
    } catch {
      schemaVersion = null; // no migrations run yet
    }
    const current = schemaIsCurrent(schemaVersion);
    return {
      ok: true,
      latencyMs: Date.now() - started,
      serverVersion: String(version.rows[0]?.v ?? '').split(' on ')[0] || null,
      tls,
      schemaVersion,
      message: current
        ? 'Connected. Schema is up to date.'
        : schemaVersion
          ? `Connected. Its tables are behind this build (expected ${EXPECTED_SCHEMA_VERSION}): press “Run pending migrations” in the Schema card.`
          : 'Connected. The database has none of the app’s tables yet: press “Run pending migrations” in the Schema card.'
    };
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - started, serverVersion: null, tls: null, schemaVersion: null, message: safeMessage(err, secrets) };
  } finally {
    if (client) await client.end().catch(() => undefined);
  }
}

/** Tests the organization's saved configuration and records the result. */
export async function runDatabaseCheck(orgId: string, by: string, makeClient?: ClientFactory): Promise<CheckOutcome> {
  const row = await getDatabaseConfigRow(orgId);
  const target = row && toTarget(row);
  if (!row || !target) throw new InfraInputError('Save a dedicated database configuration first.');
  const outcome = await testDatabaseTarget(target, makeClient);
  await recordHealthCheck(orgId, row.version, outcome, statusAfterCheck(row.status, outcome.ok, schemaIsCurrent(outcome.schemaVersion)), by);
  if (!outcome.ok) retireOrgPool(orgId, 'health check failed');
  return outcome;
}
