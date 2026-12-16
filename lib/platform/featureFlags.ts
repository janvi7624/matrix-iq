import { sequelize } from '../db';
import { cached, invalidateCache } from '../memoCache';
import { runUnscoped } from '../tenant/context';
import { normalizeOverrides, resolveFlag, type FeatureFlagRecord, type FlagOverride } from './featureFlagRules';

// Feature flags (global table platform_feature_flags, migration
// 20261207140000), edited at /platform/flags. Server only; the pure rules are
// in ./featureFlagRules.ts.
//
// For application code:
//
//   if (await isFeatureEnabled('reports.new_export', orgId)) { ... }
//
// The whole flag table is cached in-process for ~60s (one shared entry, not
// one per organization) and dropped on every write here.

const CACHE_KEY = 'platform.feature_flags';
const CACHE_TTL_MS = 60_000;

async function select<T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: 'SELECT' }))) as T[];
}

async function exec(sql: string, replacements: Record<string, unknown> = {}): Promise<void> {
  await runUnscoped(() => sequelize.query(sql, { replacements }));
}

function normalize(row: FeatureFlagRecord): FeatureFlagRecord {
  const updated = row.updated_at as unknown;
  return {
    key: row.key,
    description: row.description ?? '',
    enabled_default: row.enabled_default === true,
    org_overrides: normalizeOverrides(row.org_overrides),
    updated_at: updated instanceof Date ? updated.toISOString() : String(updated ?? ''),
    updated_by: row.updated_by ?? ''
  };
}

export async function listFeatureFlags(): Promise<FeatureFlagRecord[]> {
  const rows = await select<FeatureFlagRecord>('SELECT key, description, enabled_default, org_overrides, updated_at, updated_by FROM platform_feature_flags WHERE deleted_at IS NULL ORDER BY key');
  return rows.map(normalize);
}

export async function findFeatureFlag(key: string): Promise<FeatureFlagRecord | null> {
  const rows = await select<FeatureFlagRecord>(
    'SELECT key, description, enabled_default, org_overrides, updated_at, updated_by FROM platform_feature_flags WHERE key = :key AND deleted_at IS NULL',
    { key }
  );
  return rows[0] ? normalize(rows[0]) : null;
}

/** false when a live flag already has the key; a soft-deleted one is revived with the new values. */
export async function createFeatureFlag(input: { key: string; description: string; enabledDefault: boolean }, by: string): Promise<boolean> {
  const rows = await select<{ key: string }>(
    `INSERT INTO platform_feature_flags (key, description, enabled_default, updated_by)
     VALUES (:key, :description, :enabledDefault, :by) ON CONFLICT (key) DO UPDATE SET
       description = EXCLUDED.description, enabled_default = EXCLUDED.enabled_default, org_overrides = '{}'::jsonb,
       updated_by = EXCLUDED.updated_by, updated_at = NOW(), deleted_at = NULL
     WHERE platform_feature_flags.deleted_at IS NOT NULL
     RETURNING key`,
    { ...input, by }
  );
  invalidateCache(CACHE_KEY);
  return rows.length > 0;
}

export async function updateFeatureFlag(key: string, changes: { description?: string; enabledDefault?: boolean }, by: string): Promise<void> {
  await exec(
    `UPDATE platform_feature_flags SET
       description = COALESCE(:description, description),
       enabled_default = COALESCE(:enabledDefault, enabled_default),
       updated_by = :by, updated_at = NOW()
     WHERE key = :key AND deleted_at IS NULL`,
    { key, description: changes.description ?? null, enabledDefault: changes.enabledDefault ?? null, by }
  );
  invalidateCache(CACHE_KEY);
}

/** true / false sets the organization's override; null removes it (inherit the default). */
export async function setFeatureFlagOverride(key: string, orgId: string, value: FlagOverride, by: string): Promise<void> {
  if (value === null) {
    await exec(
      'UPDATE platform_feature_flags SET org_overrides = COALESCE(org_overrides, \'{}\'::jsonb) - :orgId, updated_by = :by, updated_at = NOW() WHERE key = :key AND deleted_at IS NULL',
      { key, orgId, by }
    );
  } else {
    await exec(
      `UPDATE platform_feature_flags SET org_overrides = COALESCE(org_overrides, '{}'::jsonb) || jsonb_build_object(CAST(:orgId AS text), CAST(:value AS boolean)),
         updated_by = :by, updated_at = NOW() WHERE key = :key AND deleted_at IS NULL`,
      { key, orgId, value, by }
    );
  }
  invalidateCache(CACHE_KEY);
}

export async function deleteFeatureFlag(key: string): Promise<void> {
  await exec('UPDATE platform_feature_flags SET deleted_at = NOW() WHERE key = :key AND deleted_at IS NULL', { key });
  invalidateCache(CACHE_KEY);
}

async function flagMap(): Promise<Map<string, FeatureFlagRecord>> {
  return runUnscoped(() =>
    cached(CACHE_KEY, CACHE_TTL_MS, async () => new Map((await listFeatureFlags()).map((f) => [f.key, f])))
  );
}

/**
 * Is `key` on for organization `orgId`? The org's override if it has one,
 * else the flag's default; an unknown flag is off. Cached ~60s. Never throws:
 * any error (table missing, database down) answers false.
 */
export async function isFeatureEnabled(key: string, orgId: string | null | undefined): Promise<boolean> {
  try {
    return resolveFlag((await flagMap()).get(key), orgId);
  } catch (error) {
    console.error('[platform] feature flag lookup failed', key, error);
    return false;
  }
}
