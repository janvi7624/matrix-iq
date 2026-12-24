import type { Transaction } from 'sequelize';
import { controlPlaneSelect, controlPlaneSequelize } from './controlPlane';
import { runUnscoped } from '../tenant/context';
import {
  configEditable,
  coordinatesChanged,
  InfraInputError,
  type DatabaseConfigInput,
  type DatabaseProvider,
  type DatabaseStatus,
  type TlsMode
} from './databaseConfigRules';
import { describeSecretRef, revokeSecret, storeLocalSecret, storeVaultSecret } from './secrets';
import { schemaIsCurrent } from './schemaVersion';

// organization_database_configs, infrastructure_health_checks — control
// plane only (docs/enterprise-saas-audit.md §4). What leaves this module for a
// browser (DatabaseConfigView) never includes a secret value.

export interface DatabaseConfigRow {
  organization_id: string;
  mode: 'shared' | 'dedicated';
  provider: DatabaseProvider;
  host: string | null;
  port: number;
  database_name: string | null;
  username: string | null;
  secret_ref: string | null;
  tls_mode: TlsMode;
  ca_cert_ref: string | null;
  allow_private_network: boolean;
  pool_max: number;
  statement_timeout_ms: number;
  status: DatabaseStatus;
  version: number;
  schema_version: string | null;
  last_checked_at: string | null;
  last_check_ok: boolean | null;
  updated_by: string;
  updated_at: string;
}

/** What the routing layer needs to open a pool. Contains a secret REFERENCE, never a value. */
export interface DatabaseTarget {
  orgId: string;
  version: number;
  host: string;
  port: number;
  database: string;
  username: string;
  secretRef: string;
  caCertRef: string | null;
  tlsMode: TlsMode;
  allowPrivateNetwork: boolean;
  poolMax: number;
  statementTimeoutMs: number;
  schemaVersion: string | null;
}

export interface DatabaseConfigView {
  organizationId: string;
  mode: 'shared' | 'dedicated';
  provider: DatabaseProvider;
  host: string | null;
  port: number;
  databaseName: string | null;
  username: string | null;
  secret: string;
  secretKind: 'env' | 'local' | 'vault' | 'aws-sm' | null;
  secretEnvName: string | null;
  tlsMode: TlsMode;
  caCertRef: string | null;
  allowPrivateNetwork: boolean;
  poolMax: number;
  statementTimeoutMs: number;
  status: DatabaseStatus;
  version: number;
  schemaVersion: string | null;
  schemaCurrent: boolean;
  lastCheckedAt: string | null;
  lastCheckOk: boolean | null;
  updatedBy: string;
  updatedAt: string | null;
}

export interface HealthCheck {
  id: string;
  configVersion: number | null;
  ok: boolean;
  latencyMs: number | null;
  serverVersion: string | null;
  tls: boolean | null;
  schemaVersion: string | null;
  message: string;
  checkedBy: string;
  checkedAt: string;
}

const COLUMNS = `organization_id, mode, provider, host, port, database_name, username, secret_ref, tls_mode, ca_cert_ref,
  allow_private_network, pool_max, statement_timeout_ms, status, version, schema_version, last_checked_at, last_check_ok, updated_by, updated_at`;

export async function getDatabaseConfigRow(orgId: string, transaction?: Transaction): Promise<DatabaseConfigRow | null> {
  const [row] = await controlPlaneSelect<DatabaseConfigRow>(
    `SELECT ${COLUMNS} FROM organization_database_configs WHERE organization_id = :orgId${transaction ? ' FOR UPDATE' : ''}`,
    { orgId },
    transaction
  );
  return row ?? null;
}

export function toTarget(row: DatabaseConfigRow): DatabaseTarget | null {
  if (row.mode !== 'dedicated' || !row.host || !row.database_name || !row.username || !row.secret_ref) return null;
  return {
    orgId: row.organization_id,
    version: row.version,
    host: row.host,
    port: row.port,
    database: row.database_name,
    username: row.username,
    secretRef: row.secret_ref,
    caCertRef: row.ca_cert_ref,
    tlsMode: row.tls_mode,
    allowPrivateNetwork: row.allow_private_network,
    poolMax: row.pool_max,
    statementTimeoutMs: row.statement_timeout_ms,
    schemaVersion: row.schema_version
  };
}

export function toView(orgId: string, row: DatabaseConfigRow | null): DatabaseConfigView {
  const ref = row?.secret_ref ?? null;
  const kind = ref ? (ref.split(':')[0] as DatabaseConfigView['secretKind']) : null;
  return {
    organizationId: orgId,
    mode: row?.mode ?? 'shared',
    provider: row?.provider ?? 'nanta_managed',
    host: row?.host ?? null,
    port: row?.port ?? 5432,
    databaseName: row?.database_name ?? null,
    username: row?.username ?? null,
    secret: describeSecretRef(ref),
    secretKind: kind,
    secretEnvName: kind === 'env' && ref ? ref.slice(4) : null,
    tlsMode: row?.tls_mode ?? 'verify-full',
    caCertRef: row?.ca_cert_ref ?? null,
    allowPrivateNetwork: row?.allow_private_network ?? false,
    poolMax: row?.pool_max ?? 3,
    statementTimeoutMs: row?.statement_timeout_ms ?? 30000,
    status: row?.status ?? 'draft',
    version: row?.version ?? 0,
    schemaVersion: row?.schema_version ?? null,
    schemaCurrent: schemaIsCurrent(row?.schema_version),
    lastCheckedAt: row?.last_checked_at ?? null,
    lastCheckOk: row?.last_check_ok ?? null,
    updatedBy: row?.updated_by ?? '',
    updatedAt: row?.updated_at ?? null
  };
}

export async function getDatabaseConfig(orgId: string): Promise<DatabaseConfigView> {
  return toView(orgId, await getDatabaseConfigRow(orgId));
}

function txn<T>(fn: (t: Transaction) => Promise<T>): Promise<T> {
  return runUnscoped(() => controlPlaneSequelize().transaction(fn));
}

/**
 * Creates or updates the configuration. A change to anything that affects the
 * connection bumps `version` and returns the status to draft (it must be
 * tested again). An active configuration cannot be changed here.
 */
export async function saveDatabaseConfig(orgId: string, input: DatabaseConfigInput, by: string): Promise<DatabaseConfigView> {
  // Store a new local secret BEFORE the transaction (its own insert); revoke
  // it again if the save fails.
  const s = input.secret;
  const newSecretRef =
    s.kind === 'env'
      ? `env:${s.name}`
      : s.kind === 'local'
        ? await storeLocalSecret(orgId, 'database_password', s.value, by)
        : s.kind === 'vault'
          ? await storeVaultSecret(orgId, 'database_password', s.value, by)
          : s.kind === 'ref'
            ? s.ref
            : null;
  // Created by this call (and so removed again if the save fails); a 'ref' belongs to its caller.
  const createdHere = s.kind === 'local' || s.kind === 'vault';

  let replacedRef: string | null = null;
  try {
    await txn(async (t) => {
      const before = await getDatabaseConfigRow(orgId, t);
      if (before && !configEditable(before.status)) {
        throw new InfraInputError('This organization is already using its dedicated database. Changing it is part of a managed cut-over, not this form.');
      }
      const secretRef = newSecretRef ?? before?.secret_ref ?? null;
      if (input.mode === 'dedicated' && !secretRef) throw new InfraInputError('Set the database password: an environment variable reference, or stored encrypted in the vault.');
      const changed = coordinatesChanged(
        before && {
          mode: before.mode,
          host: before.host,
          port: before.port,
          databaseName: before.database_name,
          username: before.username,
          tlsMode: before.tls_mode,
          caCertRef: before.ca_cert_ref,
          allowPrivateNetwork: before.allow_private_network
        },
        input
      );
      if (newSecretRef && before?.secret_ref && before.secret_ref !== newSecretRef) replacedRef = before.secret_ref;
      const status: DatabaseStatus = changed ? 'draft' : (before?.status ?? 'draft');
      await controlPlaneSequelize().query(
        `INSERT INTO organization_database_configs
           (organization_id, mode, provider, host, port, database_name, username, secret_ref, tls_mode, ca_cert_ref,
            allow_private_network, pool_max, statement_timeout_ms, status, version, created_by, updated_by)
         VALUES (:orgId, :mode, :provider, :host, :port, :databaseName, :username, :secretRef, :tlsMode, :caCertRef,
            :allowPrivateNetwork, :poolMax, :statementTimeoutMs, :status, 1, :by, :by)
         ON CONFLICT (organization_id) DO UPDATE SET
           mode = EXCLUDED.mode, provider = EXCLUDED.provider, host = EXCLUDED.host, port = EXCLUDED.port,
           database_name = EXCLUDED.database_name, username = EXCLUDED.username, secret_ref = EXCLUDED.secret_ref,
           tls_mode = EXCLUDED.tls_mode, ca_cert_ref = EXCLUDED.ca_cert_ref, allow_private_network = EXCLUDED.allow_private_network,
           pool_max = EXCLUDED.pool_max, statement_timeout_ms = EXCLUDED.statement_timeout_ms, status = EXCLUDED.status,
           version = organization_database_configs.version + 1,
           schema_version = CASE WHEN :changed THEN NULL ELSE organization_database_configs.schema_version END,
           updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        {
          transaction: t,
          replacements: {
            orgId,
            mode: input.mode,
            provider: input.provider,
            host: input.host,
            port: input.port,
            databaseName: input.databaseName,
            username: input.username,
            secretRef,
            tlsMode: input.tlsMode,
            caCertRef: input.caCertRef,
            allowPrivateNetwork: input.allowPrivateNetwork,
            poolMax: input.poolMax,
            statementTimeoutMs: input.statementTimeoutMs,
            status,
            changed,
            by
          }
        }
      );
    });
  } catch (err) {
    if (createdHere) await revokeSecret(newSecretRef, orgId).catch(() => undefined);
    throw err;
  }
  if (replacedRef) await revokeSecret(replacedRef, orgId).catch(() => undefined);
  return getDatabaseConfig(orgId);
}

/** Takes a non-active configuration out of use (it is never routed to; nothing is deleted). */
export async function setDatabaseConfigDisabled(orgId: string, disabled: boolean, by: string): Promise<DatabaseConfigView> {
  await txn(async (t) => {
    const row = await getDatabaseConfigRow(orgId, t);
    if (!row) throw new InfraInputError('There is no database configuration to change.');
    if (row.status === 'active') throw new InfraInputError('An active database is taken out of use by a managed rollback, not from this form.');
    if (!disabled && row.status !== 'disabled') return;
    await controlPlaneSequelize().query(
      `UPDATE organization_database_configs SET status = :status, version = version + 1, updated_by = :by, updated_at = NOW() WHERE organization_id = :orgId`,
      { transaction: t, replacements: { orgId, by, status: disabled ? 'disabled' : 'draft' } }
    );
  });
  return getDatabaseConfig(orgId);
}

export interface CheckOutcome {
  ok: boolean;
  latencyMs: number | null;
  serverVersion: string | null;
  tls: boolean | null;
  schemaVersion: string | null;
  message: string;
}

/** Records a connection test and moves the configuration's status (never to active). */
export async function recordHealthCheck(orgId: string, configVersion: number, outcome: CheckOutcome, nextStatus: DatabaseStatus, by: string): Promise<void> {
  await txn(async (t) => {
    await controlPlaneSequelize().query(
      `INSERT INTO infrastructure_health_checks (organization_id, target, config_version, ok, latency_ms, server_version, tls, schema_version, message, checked_by)
       VALUES (:orgId, 'database', :configVersion, :ok, :latencyMs, :serverVersion, :tls, :schemaVersion, :message, :by)`,
      {
        transaction: t,
        replacements: {
          orgId,
          configVersion,
          ok: outcome.ok,
          latencyMs: outcome.latencyMs,
          serverVersion: outcome.serverVersion?.slice(0, 120) ?? null,
          tls: outcome.tls,
          schemaVersion: outcome.schemaVersion?.slice(0, 120) ?? null,
          message: outcome.message.slice(0, 2000),
          by
        }
      }
    );
    // Only the configuration that was tested — an edit in between (a new
    // version) leaves the newer row alone.
    await controlPlaneSequelize().query(
      `UPDATE organization_database_configs
          SET last_checked_at = NOW(), last_check_ok = :ok, status = :status,
              schema_version = COALESCE(:schemaVersion, schema_version)
        WHERE organization_id = :orgId AND version = :configVersion`,
      { transaction: t, replacements: { orgId, configVersion, ok: outcome.ok, status: nextStatus, schemaVersion: outcome.schemaVersion } }
    );
  });
}

export async function listHealthChecks(orgId: string, limit = 20, target: 'database' | 'storage' = 'database'): Promise<HealthCheck[]> {
  const rows = await controlPlaneSelect<{
    id: string;
    config_version: number | null;
    ok: boolean;
    latency_ms: number | null;
    server_version: string | null;
    tls: boolean | null;
    schema_version: string | null;
    message: string;
    checked_by: string;
    checked_at: string;
  }>(
    `SELECT id, config_version, ok, latency_ms, server_version, tls, schema_version, message, checked_by, checked_at
       FROM infrastructure_health_checks WHERE organization_id = :orgId AND target = :target ORDER BY checked_at DESC LIMIT :limit`,
    { orgId, target, limit: Math.min(Math.max(limit, 1), 100) }
  );
  return rows.map((r) => ({
    id: String(r.id),
    configVersion: r.config_version,
    ok: r.ok,
    latencyMs: r.latency_ms,
    serverVersion: r.server_version,
    tls: r.tls,
    schemaVersion: r.schema_version,
    message: r.message,
    checkedBy: r.checked_by,
    checkedAt: r.checked_at
  }));
}

/** Every configuration the router may send traffic to (status active). */
export async function listActiveTargets(): Promise<DatabaseTarget[]> {
  const rows = await controlPlaneSelect<DatabaseConfigRow>(
    `SELECT ${COLUMNS} FROM organization_database_configs WHERE mode = 'dedicated' AND status = 'active'`
  );
  return rows.map(toTarget).filter((t): t is DatabaseTarget => t !== null);
}
