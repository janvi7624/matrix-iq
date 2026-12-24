import { controlPlaneSelect, controlPlaneSequelize } from './controlPlane';
import { runUnscoped } from '../tenant/context';
import { getDatabaseConfigRow, saveDatabaseConfig, toTarget, type CheckOutcome, type DatabaseConfigRow, type DatabaseTarget } from './databaseConfigStore';
import { saveStorageConfig } from './storageConfigStore';
import { testDatabaseTarget } from './connectionTest';
import { refreshRoutingSnapshot, retireOrgPool } from './databaseRouter';
import { refreshStorageSnapshot } from './storageRouter';
import { revokeSecret, storeVaultSecret, vaultAvailable } from './secrets';
import { openMigration } from './migration/migrationStore';
import {
  approvalApplies,
  requestTestable,
  type ChangeRequestRow,
  type ChangeTestResult,
  type DatabaseRequestDetails,
  type ParsedChangeRequest,
  type StorageRequestDetails
} from './changeRequestRules';
import type { DatabaseConfigInput } from './databaseConfigRules';

// infrastructure_change_requests (docs/enterprise-saas-audit.md §15) — control
// plane. An organization raises a request; only the Platform decides it.
// A submitted password is sealed in the vault BEFORE the request row is
// written and is never read back by anything but a connection.

export class ChangeRequestStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChangeRequestStateError';
  }
}

export interface ChangeRequestDeps {
  testTarget: (target: DatabaseTarget) => Promise<CheckOutcome>;
  afterDatabaseChange: (orgId: string) => Promise<void>;
  afterStorageChange: () => Promise<void>;
}

export const defaultChangeRequestDeps: ChangeRequestDeps = {
  testTarget: (t) => testDatabaseTarget(t),
  afterDatabaseChange: async (orgId) => {
    retireOrgPool(orgId, 'credentials rotated');
    await refreshRoutingSnapshot();
  },
  afterStorageChange: () => refreshStorageSnapshot()
};

const COLUMNS = `id, organization_id, kind, status, details, message, secret_ref, submitted_by, decided_by, decision_note,
  decided_at, last_test, created_at, updated_at`;

async function exec(sql: string, replacements: Record<string, unknown>): Promise<void> {
  await runUnscoped(() => controlPlaneSequelize().query(sql, { replacements }));
}

/** One request of this organization (null for another organization's id). */
export async function getChangeRequest(id: string, orgId: string): Promise<ChangeRequestRow | null> {
  const [row] = await controlPlaneSelect<ChangeRequestRow>(
    `SELECT ${COLUMNS} FROM infrastructure_change_requests WHERE id = :id AND organization_id = :orgId`,
    { id, orgId }
  );
  return row ?? null;
}

export async function listChangeRequests(orgId: string, limit = 25): Promise<ChangeRequestRow[]> {
  return controlPlaneSelect<ChangeRequestRow>(
    `SELECT ${COLUMNS} FROM infrastructure_change_requests WHERE organization_id = :orgId ORDER BY created_at DESC LIMIT :limit`,
    { orgId, limit }
  );
}

/** Every organization's requests waiting for a decision (the Platform's inbox). */
export async function listOpenChangeRequests(): Promise<(ChangeRequestRow & { organization_name: string })[]> {
  return controlPlaneSelect<ChangeRequestRow & { organization_name: string }>(
    `SELECT ${COLUMNS.split(',').map((c) => `r.${c.trim()}`).join(', ')}, o.name AS organization_name
       FROM infrastructure_change_requests r JOIN organizations o ON o.id = r.organization_id
      WHERE r.status = 'submitted' ORDER BY r.created_at`
  );
}

function dedicatedRow(row: DatabaseConfigRow | null): row is DatabaseConfigRow {
  return !!row && row.mode === 'dedicated' && !!row.host;
}

/** Records a new request. The password, if any, goes to the vault first. */
export async function createChangeRequest(orgId: string, parsed: ParsedChangeRequest, by: string): Promise<ChangeRequestRow> {
  if (parsed.kind === 'database_password' && !dedicatedRow(await getDatabaseConfigRow(orgId))) {
    throw new ChangeRequestStateError('There is no dedicated database to rotate the password of.');
  }
  let secretRef: string | null = null;
  if (parsed.password) {
    if (!vaultAvailable()) throw new ChangeRequestStateError('Passwords cannot be accepted right now: the secure vault is not configured. Contact NANTA TECH.');
    secretRef = await storeVaultSecret(orgId, 'database_password', parsed.password, by);
  }
  try {
    const [row] = await controlPlaneSelect<ChangeRequestRow>(
      `INSERT INTO infrastructure_change_requests (organization_id, kind, details, message, secret_ref, submitted_by)
       VALUES (:orgId, :kind, CAST(:details AS jsonb), :message, :secretRef, :by) RETURNING ${COLUMNS}`,
      { orgId, kind: parsed.kind, details: JSON.stringify(parsed.details), message: parsed.message, secretRef, by: by.slice(0, 255) }
    );
    return row;
  } catch (error) {
    await revokeSecret(secretRef, orgId).catch(() => undefined);
    if ((error as { name?: string })?.name === 'SequelizeUniqueConstraintError' || /infra_cr_one_open/.test(String((error as Error)?.message))) {
      throw new ChangeRequestStateError('A request of this kind is already waiting. Cancel it first, or wait for NANTA TECH to decide.');
    }
    throw error;
  }
}

/** Moves a submitted request to a final state; returns it, or null if it was no longer submitted. */
async function close(id: string, orgId: string, status: 'cancelled' | 'rejected', by: string, note: string | null): Promise<ChangeRequestRow | null> {
  const [row] = await controlPlaneSelect<ChangeRequestRow>(
    `UPDATE infrastructure_change_requests
        SET status = :status, updated_at = NOW(),
            decided_by = CASE WHEN :status = 'rejected' THEN :by ELSE decided_by END,
            decided_at = CASE WHEN :status = 'rejected' THEN NOW() ELSE decided_at END,
            decision_note = CASE WHEN :status = 'rejected' THEN :note ELSE decision_note END
      WHERE id = :id AND organization_id = :orgId AND status = 'submitted' RETURNING ${COLUMNS}`,
    { id, orgId, status, by: by.slice(0, 255), note }
  );
  if (row) await revokeSecret(row.secret_ref, orgId);
  return row ?? null;
}

export async function cancelChangeRequest(id: string, orgId: string, by: string): Promise<ChangeRequestRow> {
  const row = await close(id, orgId, 'cancelled', by, null);
  if (!row) throw new ChangeRequestStateError('Only a request that is still waiting can be cancelled.');
  return row;
}

export async function rejectChangeRequest(id: string, orgId: string, by: string, note: string): Promise<ChangeRequestRow> {
  const row = await close(id, orgId, 'rejected', by, note || null);
  if (!row) throw new ChangeRequestStateError('Only a request that is still waiting can be declined.');
  return row;
}

function inputFromRow(row: DatabaseConfigRow, secretRef: string): DatabaseConfigInput {
  return {
    mode: 'dedicated',
    provider: row.provider,
    host: row.host,
    port: row.port,
    databaseName: row.database_name,
    username: row.username,
    tlsMode: row.tls_mode,
    caCertRef: row.ca_cert_ref,
    allowPrivateNetwork: row.allow_private_network,
    poolMax: row.pool_max,
    statementTimeoutMs: row.statement_timeout_ms,
    secret: { kind: 'ref', ref: secretRef }
  };
}

/**
 * Replaces the password of a database the organization is ALREADY served
 * from. The new password must work first (a real connection test); then the
 * reference is swapped in one statement (only if nothing else changed the
 * configuration meanwhile), the old secret revoked and the organization's
 * pool restarted, so new connections use the new password.
 */
export async function rotateActiveDatabaseSecret(orgId: string, newRef: string, by: string, deps: ChangeRequestDeps = defaultChangeRequestDeps): Promise<CheckOutcome> {
  const row = await getDatabaseConfigRow(orgId);
  const target = row && toTarget(row);
  if (!row || !target || row.status !== 'active') throw new ChangeRequestStateError('The organization is not served from a dedicated database.');
  if (await openMigration(orgId)) throw new ChangeRequestStateError('A data migration for this organization is open. Finish or roll it back first.');
  const outcome = await deps.testTarget({ ...target, secretRef: newRef });
  if (!outcome.ok) throw new ChangeRequestStateError(`The new password did not work, so nothing was changed: ${outcome.message}`);
  const [updated] = await controlPlaneSelect<{ version: number }>(
    `UPDATE organization_database_configs SET secret_ref = :newRef, version = version + 1, updated_by = :by, updated_at = NOW()
      WHERE organization_id = :orgId AND version = :version AND status = 'active' RETURNING version`,
    { orgId, newRef, by, version: row.version }
  );
  if (!updated) throw new ChangeRequestStateError('The database configuration changed meanwhile. Try again.');
  await revokeSecret(row.secret_ref, orgId).catch(() => undefined);
  await deps.afterDatabaseChange(orgId).catch(() => undefined);
  return outcome;
}

async function apply(row: ChangeRequestRow, by: string, deps: ChangeRequestDeps): Promise<void> {
  const orgId = row.organization_id;
  if (row.kind === 'storage') {
    const d = row.details as StorageRequestDetails;
    await saveStorageConfig(orgId, { mode: d.mode, bucket: d.bucket, region: d.region, prefix: d.prefix, kmsKeyArn: d.kmsKeyArn, expectedBucketOwner: d.expectedBucketOwner }, by);
    await deps.afterStorageChange().catch(() => undefined);
    return;
  }
  if (!row.secret_ref) throw new ChangeRequestStateError('The request has no password.');
  const current = await getDatabaseConfigRow(orgId);
  if (row.kind === 'database_password') {
    if (!dedicatedRow(current)) throw new ChangeRequestStateError('There is no dedicated database to rotate the password of.');
    if (current.status === 'active') {
      await rotateActiveDatabaseSecret(orgId, row.secret_ref, by, deps);
      return;
    }
    if (await openMigration(orgId)) throw new ChangeRequestStateError('A data migration for this organization is open. Finish, roll back or abort it first.');
    await saveDatabaseConfig(orgId, inputFromRow(current, row.secret_ref), by);
    return;
  }
  // database
  if (await openMigration(orgId)) throw new ChangeRequestStateError('A data migration for this organization is open. Finish, roll back or abort it first.');
  if (current?.status === 'active') {
    throw new ChangeRequestStateError('This organization is already served from a dedicated database. Moving to another one is a managed migration: roll back first.');
  }
  const d = row.details as DatabaseRequestDetails;
  await saveDatabaseConfig(
    orgId,
    {
      mode: 'dedicated',
      provider: d.provider,
      host: d.host,
      port: d.port ?? 5432,
      databaseName: d.databaseName,
      username: d.username,
      tlsMode: d.tlsMode ?? 'verify-full',
      caCertRef: null,
      allowPrivateNetwork: d.allowPrivateNetwork,
      // NANTA's operational defaults; adjustable on the Platform afterwards.
      poolMax: 3,
      statementTimeoutMs: 30000,
      secret: { kind: 'ref', ref: row.secret_ref }
    },
    by
  );
}

/**
 * Approves a submitted request. Requests that change configuration are
 * applied here (always as a draft that must be tested — nothing goes live on
 * approval, except a password rotation, which is tested first). If applying
 * fails, the request returns to "submitted" and nothing changed.
 */
export async function approveChangeRequest(
  id: string,
  orgId: string,
  by: string,
  note: string,
  deps: ChangeRequestDeps = defaultChangeRequestDeps
): Promise<{ request: ChangeRequestRow; applied: boolean }> {
  const [claimed] = await controlPlaneSelect<ChangeRequestRow>(
    `UPDATE infrastructure_change_requests SET status = 'approved', decided_by = :by, decided_at = NOW(), decision_note = :note, updated_at = NOW()
      WHERE id = :id AND organization_id = :orgId AND status = 'submitted' RETURNING ${COLUMNS}`,
    { id, orgId, by: by.slice(0, 255), note: note || null }
  );
  if (!claimed) throw new ChangeRequestStateError('Only a request that is still waiting can be approved.');
  const applies = approvalApplies(claimed.kind, claimed.details);
  if (applies) {
    try {
      await apply(claimed, by, deps);
    } catch (error) {
      await exec(
        `UPDATE infrastructure_change_requests SET status = 'submitted', decided_by = NULL, decided_at = NULL, decision_note = NULL, updated_at = NOW() WHERE id = :id`,
        { id }
      );
      throw error;
    }
  }
  return { request: claimed, applied: applies };
}

/**
 * Tries a submitted database request's connection BEFORE approval (the
 * target guard, TLS and the vault secret all apply). Records the result on
 * the request. Never changes any configuration.
 *
 * Started by the ORGANIZATION, private addresses are always refused, even
 * for an on-premises database on a VPN: otherwise a customer could make
 * NANTA's server probe NANTA's own private network. Those are tested by the
 * Platform.
 */
export async function testChangeRequest(
  id: string,
  orgId: string,
  by: string,
  initiator: 'organization' | 'platform',
  deps: ChangeRequestDeps = defaultChangeRequestDeps
): Promise<ChangeTestResult> {
  const row = await getChangeRequest(id, orgId);
  if (!row || !requestTestable(row.kind, row.details, row.status) || !row.secret_ref) {
    throw new ChangeRequestStateError('This request cannot be tested.');
  }
  let target: DatabaseTarget;
  if (row.kind === 'database_password') {
    const current = await getDatabaseConfigRow(orgId);
    const t = current && toTarget(current);
    if (!t) throw new ChangeRequestStateError('There is no dedicated database to test the password against.');
    target = { ...t, secretRef: row.secret_ref };
  } else {
    const d = row.details as DatabaseRequestDetails;
    target = {
      orgId,
      version: 0,
      host: d.host!,
      port: d.port ?? 5432,
      database: d.databaseName!,
      username: d.username!,
      secretRef: row.secret_ref,
      caCertRef: null,
      tlsMode: d.tlsMode ?? 'verify-full',
      allowPrivateNetwork: d.allowPrivateNetwork,
      poolMax: 1,
      statementTimeoutMs: 10000,
      schemaVersion: null
    };
  }
  if (initiator === 'organization') target = { ...target, allowPrivateNetwork: false };
  const outcome = await deps.testTarget(target);
  const result: ChangeTestResult = {
    ok: outcome.ok,
    message: outcome.message,
    latencyMs: outcome.latencyMs ?? null,
    tls: outcome.tls ?? null,
    at: new Date().toISOString(),
    by: by.slice(0, 255)
  };
  await exec('UPDATE infrastructure_change_requests SET last_test = CAST(:t AS jsonb), updated_at = NOW() WHERE id = :id AND organization_id = :orgId', {
    id,
    orgId,
    t: JSON.stringify(result)
  });
  return result;
}
