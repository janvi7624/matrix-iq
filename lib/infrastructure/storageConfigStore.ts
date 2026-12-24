import { randomBytes } from 'node:crypto';
import type { Transaction } from 'sequelize';
import { controlPlaneSelect, controlPlaneSequelize } from './controlPlane';
import { runUnscoped } from '../tenant/context';
import {
  activationProblem,
  StorageInputError,
  storageLocationLocked,
  type StorageConfigInput,
  type StorageMode,
  type StorageStatus
} from './storageConfigRules';
import type { CheckOutcome } from './databaseConfigStore';

// organization_storage_configs (control plane). No credentials are stored:
// NANTA's S3 principal is granted access by the bucket policy.

export interface StorageConfigRow {
  organization_id: string;
  mode: StorageMode;
  bucket: string | null;
  region: string | null;
  prefix: string;
  kms_key_arn: string | null;
  expected_bucket_owner: string | null;
  ownership_token: string;
  status: StorageStatus;
  version: number;
  activated_at: string | null;
  last_checked_at: string | null;
  last_check_ok: boolean | null;
  last_check_version: number | null;
  updated_by: string;
  updated_at: string;
}

export interface StorageConfigView {
  organizationId: string;
  mode: StorageMode;
  bucket: string | null;
  region: string | null;
  prefix: string;
  kmsKeyArn: string | null;
  expectedBucketOwner: string | null;
  ownershipToken: string | null;
  status: StorageStatus;
  version: number;
  activatedAt: string | null;
  locked: boolean;
  lastCheckedAt: string | null;
  lastCheckOk: boolean | null;
  lastCheckVersion: number | null;
  updatedBy: string;
  updatedAt: string | null;
}

/** What the storage router needs. `writable` false = read-only (disabled after use). */
export interface StorageTarget {
  orgId: string;
  version: number;
  mode: Exclude<StorageMode, 'shared'>;
  bucket: string;
  region: string;
  prefix: string;
  kmsKeyArn: string | null;
  expectedBucketOwner: string | null;
  writable: boolean;
}

const COLUMNS = `organization_id, mode, bucket, region, prefix, kms_key_arn, expected_bucket_owner, ownership_token, status, version,
  activated_at, last_checked_at, last_check_ok, last_check_version, updated_by, updated_at`;

export async function getStorageConfigRow(orgId: string, transaction?: Transaction): Promise<StorageConfigRow | null> {
  const [row] = await controlPlaneSelect<StorageConfigRow>(
    `SELECT ${COLUMNS} FROM organization_storage_configs WHERE organization_id = :orgId${transaction ? ' FOR UPDATE' : ''}`,
    { orgId },
    transaction
  );
  return row ?? null;
}

export function toStorageTarget(row: StorageConfigRow): StorageTarget | null {
  if (row.mode === 'shared' || !row.bucket || !row.region || !row.activated_at) return null;
  return {
    orgId: row.organization_id,
    version: row.version,
    mode: row.mode,
    bucket: row.bucket,
    region: row.region,
    prefix: row.prefix,
    kmsKeyArn: row.kms_key_arn,
    expectedBucketOwner: row.expected_bucket_owner,
    writable: row.status === 'active'
  };
}

export function toStorageView(orgId: string, row: StorageConfigRow | null): StorageConfigView {
  return {
    organizationId: orgId,
    mode: row?.mode ?? 'shared',
    bucket: row?.bucket ?? null,
    region: row?.region ?? null,
    prefix: row?.prefix ?? '',
    kmsKeyArn: row?.kms_key_arn ?? null,
    expectedBucketOwner: row?.expected_bucket_owner ?? null,
    // Not a secret (it proves control of the bucket only when it appears IN
    // the bucket), but only meaningful for a customer bucket.
    ownershipToken: row?.mode === 'customer_s3' ? row.ownership_token : null,
    status: row?.status ?? 'draft',
    version: row?.version ?? 0,
    activatedAt: row?.activated_at ?? null,
    locked: storageLocationLocked(row?.activated_at ?? null),
    lastCheckedAt: row?.last_checked_at ?? null,
    lastCheckOk: row?.last_check_ok ?? null,
    lastCheckVersion: row?.last_check_version ?? null,
    updatedBy: row?.updated_by ?? '',
    updatedAt: row?.updated_at ?? null
  };
}

export async function getStorageConfig(orgId: string): Promise<StorageConfigView> {
  return toStorageView(orgId, await getStorageConfigRow(orgId));
}

function txn<T>(fn: (t: Transaction) => Promise<T>): Promise<T> {
  return runUnscoped(() => controlPlaneSequelize().transaction(fn));
}

function sameLocation(row: StorageConfigRow, input: StorageConfigInput): boolean {
  return (
    row.mode === input.mode &&
    row.bucket === input.bucket &&
    row.region === input.region &&
    row.prefix === input.prefix &&
    row.kms_key_arn === input.kmsKeyArn &&
    row.expected_bucket_owner === input.expectedBucketOwner
  );
}

const newToken = () => randomBytes(24).toString('hex');

/**
 * Creates or updates the configuration. Any change returns it to draft with a
 * new version (it must be tested again) and a new ownership token when the
 * bucket or prefix changed. A location that has received files is locked.
 */
export async function saveStorageConfig(orgId: string, input: StorageConfigInput, by: string): Promise<StorageConfigView> {
  await txn(async (t) => {
    const before = await getStorageConfigRow(orgId, t);
    if (before && sameLocation(before, input)) return;
    if (before && storageLocationLocked(before.activated_at)) {
      throw new StorageInputError('This storage location already holds files, so it cannot be changed. Moving files to another location is a managed migration.');
    }
    const keepToken = before && before.bucket === input.bucket && before.prefix === input.prefix && before.expected_bucket_owner === input.expectedBucketOwner;
    await controlPlaneSequelize().query(
      `INSERT INTO organization_storage_configs
         (organization_id, mode, bucket, region, prefix, kms_key_arn, expected_bucket_owner, ownership_token, status, version, created_by, updated_by)
       VALUES (:orgId, :mode, :bucket, :region, :prefix, :kms, :owner, :token, 'draft', 1, :by, :by)
       ON CONFLICT (organization_id) DO UPDATE SET
         mode = EXCLUDED.mode, bucket = EXCLUDED.bucket, region = EXCLUDED.region, prefix = EXCLUDED.prefix,
         kms_key_arn = EXCLUDED.kms_key_arn, expected_bucket_owner = EXCLUDED.expected_bucket_owner,
         ownership_token = EXCLUDED.ownership_token, status = 'draft',
         version = organization_storage_configs.version + 1, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      {
        transaction: t,
        replacements: {
          orgId,
          mode: input.mode,
          bucket: input.bucket,
          region: input.region,
          prefix: input.prefix,
          kms: input.kmsKeyArn,
          owner: input.expectedBucketOwner,
          token: keepToken ? before!.ownership_token : newToken(),
          by
        }
      }
    );
  });
  return getStorageConfig(orgId);
}

/** New uploads go to this location from now on. Requires a recent successful test of this version. */
export async function activateStorageConfig(orgId: string, by: string, now = new Date()): Promise<StorageConfigView> {
  await txn(async (t) => {
    const row = await getStorageConfigRow(orgId, t);
    if (!row) throw new StorageInputError('There is no storage configuration to activate.');
    const problem = activationProblem(
      { mode: row.mode, status: row.status, version: row.version, lastCheckOk: row.last_check_ok, lastCheckVersion: row.last_check_version, lastCheckedAt: row.last_checked_at },
      now
    );
    if (problem) throw new StorageInputError(problem);
    await controlPlaneSequelize().query(
      `UPDATE organization_storage_configs
          SET status = 'active', activated_at = COALESCE(activated_at, NOW()), updated_by = :by, updated_at = NOW()
        WHERE organization_id = :orgId`,
      { transaction: t, replacements: { orgId, by } }
    );
  });
  return getStorageConfig(orgId);
}

/**
 * New uploads go back to the shared store. A location that received files
 * stays readable (read-only), so nothing already stored there is lost.
 */
export async function disableStorageConfig(orgId: string, by: string): Promise<StorageConfigView> {
  await txn(async (t) => {
    const row = await getStorageConfigRow(orgId, t);
    if (!row) throw new StorageInputError('There is no storage configuration to disable.');
    if (row.status === 'disabled') return;
    await controlPlaneSequelize().query(
      `UPDATE organization_storage_configs SET status = 'disabled', updated_by = :by, updated_at = NOW() WHERE organization_id = :orgId`,
      { transaction: t, replacements: { orgId, by } }
    );
  });
  return getStorageConfig(orgId);
}

/**
 * After every file has been copied back to NANTA's store and verified: the
 * organization's bucket is no longer read from (and its configuration can be
 * edited again). Only for a disabled location. Returns whether it changed.
 */
export async function releaseStorageLocation(orgId: string, by: string): Promise<boolean> {
  const rows = await controlPlaneSelect<{ organization_id: string }>(
    `UPDATE organization_storage_configs SET activated_at = NULL, updated_by = :by, updated_at = NOW()
      WHERE organization_id = :orgId AND status = 'disabled' AND activated_at IS NOT NULL
      RETURNING organization_id`,
    { orgId, by }
  );
  return rows.length > 0;
}

export async function recordStorageCheck(orgId: string, configVersion: number, outcome: CheckOutcome, nextStatus: StorageStatus, by: string): Promise<void> {
  await txn(async (t) => {
    await controlPlaneSequelize().query(
      `INSERT INTO infrastructure_health_checks (organization_id, target, config_version, ok, latency_ms, tls, message, checked_by)
       VALUES (:orgId, 'storage', :configVersion, :ok, :latencyMs, true, :message, :by)`,
      { transaction: t, replacements: { orgId, configVersion, ok: outcome.ok, latencyMs: outcome.latencyMs, message: outcome.message.slice(0, 2000), by } }
    );
    await controlPlaneSequelize().query(
      `UPDATE organization_storage_configs
          SET last_checked_at = NOW(), last_check_ok = :ok, last_check_version = :configVersion, status = :status
        WHERE organization_id = :orgId AND version = :configVersion`,
      { transaction: t, replacements: { orgId, configVersion, ok: outcome.ok, status: nextStatus } }
    );
  });
}

/** Every location the router reads from (it has received files) — writable when active. */
export async function listRoutedStorage(): Promise<StorageTarget[]> {
  const rows = await controlPlaneSelect<StorageConfigRow>(
    `SELECT ${COLUMNS} FROM organization_storage_configs WHERE mode <> 'shared' AND activated_at IS NOT NULL`
  );
  return rows.map(toStorageTarget).filter((t): t is StorageTarget => t !== null);
}
