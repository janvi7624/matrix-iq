import { getDatabaseConfig, listHealthChecks } from './databaseConfigStore';
import { storageSetup } from './storageSetup';
import { openMigration } from './migration/migrationStore';
import { vaultAvailable } from './secrets';
import { getDbUsage, getStorageUsage } from '../platform/costs';
import { buildOrgInfrastructureView } from './orgInfrastructureView';
import type { OrgInfrastructureView } from './orgInfrastructureShared';

// Gathers what /settings/infrastructure shows for ONE organization (the
// session's — callers never pass an id from the request).
//
// Usage comes from the Platform's hourly snapshots (one scan for every
// organization, shared and cached). A page never waits on a cold scan for
// more than USAGE_WAIT_MS: it shows "being calculated" and the scan finishes
// in the background for the next visit.

const USAGE_WAIT_MS = 2500;

function within<T>(p: Promise<T>, ms: number): Promise<T | 'pending'> {
  return Promise.race([p, new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), ms))]);
}

export async function loadOrgInfrastructure(orgId: string): Promise<OrgInfrastructureView> {
  const [database, databaseChecks, setup, migration] = await Promise.all([
    getDatabaseConfig(orgId),
    listHealthChecks(orgId, 5, 'database'),
    storageSetup(orgId),
    openMigration(orgId)
  ]);
  const [db, files] = await Promise.all([
    within(getDbUsage().catch(() => null), USAGE_WAIT_MS),
    within(getStorageUsage().catch(() => null), USAGE_WAIT_MS)
  ]);
  const dbOrg = db && db !== 'pending' ? db.byOrg[orgId] : null;
  const filesOrg = files && files !== 'pending' ? files.byOrg[orgId] : null;
  return buildOrgInfrastructureView({
    database,
    databaseChecks,
    storage: setup.config,
    storageChecks: setup.checks,
    storagePolicy: setup.policy,
    nantaPrincipalArn: setup.principalArn,
    migration: migration && { status: migration.status, step: migration.step, created_at: migration.created_at },
    dbUsage: db && db !== 'pending' ? { rows: dbOrg?.rows ?? 0, bytes: dbOrg?.bytes ?? 0, asOf: db.generatedAt } : null,
    fileUsage:
      files && files !== 'pending' && files.status !== 'unavailable'
        ? {
            files: filesOrg?.files ?? 0,
            bytes: filesOrg?.bytes ?? 0,
            asOf: files.generatedAt,
            note: [files.status === 'partial' ? 'A lower bound — the count stopped early.' : null, setup.config.mode !== 'shared' ? 'Counts NANTA TECH storage only, not files in your own bucket.' : null]
              .filter(Boolean)
              .join(' ') || null
          }
        : null,
    usagePending: db === 'pending' || files === 'pending',
    vaultAvailable: vaultAvailable()
  });
}
