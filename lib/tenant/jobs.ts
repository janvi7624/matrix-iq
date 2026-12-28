import { sequelize } from '../db';
import { runAsOrg, runUnscoped, tenantScopingMode } from './context';
import { serviceState, type ServiceOrg } from '../platform/serviceLifecycle';
import { NANTA_ORG_ID } from './organizations';
import { jobEntitled } from '../entitlements';
import { ensureRoutingSnapshot } from '../infrastructure/databaseRouter';
import { orgWriteLock } from '../infrastructure/writeLocks';

// Background work runs once per organization, each inside its own tenant
// context (docs/platform-multi-tenancy-design.md §6 "Jobs"). One org failing
// is logged and never stops the others.

/** Organizations whose jobs should run: everything not suspended/cancelled/deleted or stopped after its trial or subscription ended, or with `everyStatus` all of them. */
export async function listJobOrganizationIds(everyStatus = false): Promise<string[]> {
  // Before the migration (scoping off) there is no organizations table to
  // ask — and only NANTA exists.
  if (tenantScopingMode() === 'off') return [NANTA_ORG_ID];
  try {
    const rows = (await runUnscoped(() =>
      sequelize.query(`SELECT id, status, trial_ends_at, profile FROM organizations ${everyStatus ? '' : "WHERE status IN ('trial', 'active', 'past_due') "}ORDER BY created_at`, { type: 'SELECT' })
    )) as ServiceOrg[];
    const now = new Date();
    const running = everyStatus ? rows : rows.filter((r) => serviceState(r, now).phase !== 'stopped');
    return rows.length ? running.map((r) => r.id) : [NANTA_ORG_ID];
  } catch (error) {
    console.error('[tenant] could not list organizations for jobs; running NANTA only.', error);
    return [NANTA_ORG_ID];
  }
}

export interface OrgJobResult<T> {
  orgId: string;
  result?: T;
  error?: string;
  /** Set when the organization was not run (e.g. not entitled to the job's module). */
  skipped?: string;
}

export interface JobOptions {
  /**
   * The Module Master module this job belongs to (lib/moduleCatalog.ts).
   * Organizations not entitled to it are skipped — in MODULE_ENTITLEMENTS
   * enforce mode; observe mode logs and runs it anyway. Omit for jobs that
   * belong to the platform itself.
   */
  module?: string;
  /** Also run for suspended, cancelled and deleted organizations: for deleting old data, which must not wait for them to return. */
  everyStatus?: boolean;
}

/** Runs `job` for every active organization, sequentially, isolating failures. */
export async function forEachJobOrganization<T>(label: string, job: () => Promise<T>, options: JobOptions = {}): Promise<OrgJobResult<T>[]> {
  const out: OrgJobResult<T>[] = [];
  // Dedicated databases: know which organizations have one before running
  // any. If the snapshot can't load, each organization's queries refuse to
  // run (and are reported as failed) rather than reaching the wrong database.
  await ensureRoutingSnapshot().catch((error) => console.error(`[${label}] database routing unavailable.`, error));
  for (const orgId of await listJobOrganizationIds(options.everyStatus)) {
    // Data being moved to another database (docs/enterprise-saas-audit.md §14):
    // its writes are refused anyway, so the job waits for the next run.
    if ((await orgWriteLock(orgId).catch(() => null)) === 'migrating') {
      out.push({ orgId, skipped: 'data migration in progress' });
      continue;
    }
    if (options.module && !(await jobEntitled(orgId, options.module, label))) {
      out.push({ orgId, skipped: `not entitled to module "${options.module}"` });
      continue;
    }
    try {
      out.push({ orgId, result: await runAsOrg(orgId, job) });
    } catch (error) {
      console.error(`[${label}] failed for organization ${orgId}; continuing with the next.`, error);
      out.push({ orgId, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return out;
}

/** Cron responses keep their old single-result shape while there is one organization. */
export function cronResponseBody<T>(results: OrgJobResult<T>[]): unknown {
  return results.length === 1 && !results[0].error && !results[0].skipped ? results[0].result : { organizations: results };
}
