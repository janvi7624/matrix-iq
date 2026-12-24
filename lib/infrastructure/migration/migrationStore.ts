import type { Transaction } from 'sequelize';
import { controlPlaneSelect, controlPlaneSequelize } from '../controlPlane';
import { runUnscoped } from '../../tenant/context';
import type { LockKind } from '../writeLocks';
import { noteWriteLock } from '../writeLocks';
import type { TableChecksum } from './plan';

// database_migrations, database_migration_logs, organization_write_locks —
// control plane.

export type MigrationStatus = 'running' | 'verified' | 'failed' | 'cut_over' | 'rolling_back' | 'rolled_back' | 'aborted';
export const OPEN_STATUSES: MigrationStatus[] = ['running', 'verified', 'cut_over', 'rolling_back'];

export interface MigrationRow {
  id: string;
  organization_id: string;
  direction: 'to_dedicated';
  config_version: number;
  status: MigrationStatus;
  step: string;
  plan: { tenantTables: string[]; references: string[]; cyclic: string[] } | null;
  source_checksums: Record<string, TableChecksum> | null;
  target_checksums: Record<string, TableChecksum> | null;
  rows_copied: string | number;
  error: string | null;
  started_by: string;
  cut_over_at: string | null;
  cut_over_by: string | null;
  retain_until: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MigrationLog {
  id: string;
  at: string;
  step: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export class MigrationStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationStateError';
  }
}

export function migrationTxn<T>(fn: (t: Transaction) => Promise<T>): Promise<T> {
  return runUnscoped(() => controlPlaneSequelize().transaction(fn));
}

async function exec(sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<void> {
  await runUnscoped(() => controlPlaneSequelize().query(sql, { replacements, transaction }));
}

export async function findMigration(id: string, transaction?: Transaction): Promise<MigrationRow | null> {
  const [row] = await controlPlaneSelect<MigrationRow>(`SELECT * FROM database_migrations WHERE id = :id${transaction ? ' FOR UPDATE' : ''}`, { id }, transaction);
  return row ?? null;
}

export async function openMigration(orgId: string): Promise<MigrationRow | null> {
  const [row] = await controlPlaneSelect<MigrationRow>(
    `SELECT * FROM database_migrations WHERE organization_id = :orgId AND status IN (:open) ORDER BY created_at DESC LIMIT 1`,
    { orgId, open: OPEN_STATUSES }
  );
  return row ?? null;
}

export async function listMigrations(orgId: string, limit = 10): Promise<MigrationRow[]> {
  return controlPlaneSelect<MigrationRow>('SELECT * FROM database_migrations WHERE organization_id = :orgId ORDER BY created_at DESC LIMIT :limit', { orgId, limit });
}

export async function listMigrationLogs(migrationId: string, limit = 200): Promise<MigrationLog[]> {
  const rows = await controlPlaneSelect<MigrationLog>(
    'SELECT id, at, step, level, message FROM database_migration_logs WHERE migration_id = :migrationId ORDER BY id DESC LIMIT :limit',
    { migrationId, limit }
  );
  return rows.reverse().map((r) => ({ ...r, id: String(r.id) }));
}

export async function createMigration(orgId: string, configVersion: number, by: string, transaction: Transaction): Promise<string> {
  const [row] = await controlPlaneSelect<{ id: string }>(
    `INSERT INTO database_migrations (organization_id, config_version, status, step, started_by)
     VALUES (:orgId, :configVersion, 'running', 'lock', :by) RETURNING id`,
    { orgId, configVersion, by },
    transaction
  );
  return row.id;
}

export async function updateMigration(id: string, patch: Partial<Record<'status' | 'step' | 'error', string | null>> & {
  plan?: unknown;
  sourceChecksums?: unknown;
  targetChecksums?: unknown;
  rowsCopied?: number;
  finished?: boolean;
}, transaction?: Transaction): Promise<void> {
  const sets: string[] = ['updated_at = NOW()'];
  const r: Record<string, unknown> = { id };
  if (patch.status !== undefined) {
    sets.push('status = :status');
    r.status = patch.status;
  }
  if (patch.step !== undefined) {
    sets.push('step = :step');
    r.step = patch.step;
  }
  if (patch.error !== undefined) {
    sets.push('error = :error');
    r.error = patch.error;
  }
  if (patch.plan !== undefined) {
    sets.push('plan = CAST(:plan AS jsonb)');
    r.plan = JSON.stringify(patch.plan);
  }
  if (patch.sourceChecksums !== undefined) {
    sets.push('source_checksums = CAST(:sc AS jsonb)');
    r.sc = JSON.stringify(patch.sourceChecksums);
  }
  if (patch.targetChecksums !== undefined) {
    sets.push('target_checksums = CAST(:tc AS jsonb)');
    r.tc = JSON.stringify(patch.targetChecksums);
  }
  if (patch.rowsCopied !== undefined) {
    sets.push('rows_copied = :rows');
    r.rows = patch.rowsCopied;
  }
  if (patch.finished) sets.push('finished_at = NOW()');
  await exec(`UPDATE database_migrations SET ${sets.join(', ')} WHERE id = :id`, r, transaction);
}

export async function logMigration(id: string, step: string, level: MigrationLog['level'], message: string, details?: unknown): Promise<void> {
  await exec(
    'INSERT INTO database_migration_logs (migration_id, step, level, message, details) VALUES (:id, :step, :level, :message, CAST(:details AS jsonb))',
    { id, step, level, message: message.slice(0, 4000), details: details === undefined ? null : JSON.stringify(details) }
  );
}

export async function setWriteLock(orgId: string, kind: LockKind, migrationId: string, reason: string, transaction: Transaction): Promise<void> {
  await exec(
    `INSERT INTO organization_write_locks (organization_id, kind, migration_id, reason) VALUES (:orgId, :kind, :migrationId, :reason)
     ON CONFLICT (organization_id) DO UPDATE SET kind = EXCLUDED.kind, migration_id = EXCLUDED.migration_id, reason = EXCLUDED.reason, created_at = NOW()`,
    { orgId, kind, migrationId, reason },
    transaction
  );
  transaction.afterCommit(() => noteWriteLock(orgId, kind));
}

export async function clearWriteLock(orgId: string, transaction: Transaction): Promise<void> {
  await exec('DELETE FROM organization_write_locks WHERE organization_id = :orgId', { orgId }, transaction);
  transaction.afterCommit(() => noteWriteLock(orgId, null));
}

export async function writeLockOf(orgId: string): Promise<{ kind: LockKind; migration_id: string | null; created_at: string } | null> {
  const [row] = await controlPlaneSelect<{ kind: LockKind; migration_id: string | null; created_at: string }>(
    'SELECT kind, migration_id, created_at FROM organization_write_locks WHERE organization_id = :orgId',
    { orgId }
  );
  return row ?? null;
}
