import { sequelize } from '../db';
import { runAsOrg, runUnscoped, tenantScopingMode } from './context';
import { NANTA_ORG_ID } from './organizations';

// Background work runs once per organization, each inside its own tenant
// context (docs/platform-multi-tenancy-design.md §6 "Jobs"). One org failing
// is logged and never stops the others.

/** Organizations whose jobs should run: everything not suspended/cancelled/deleted. */
export async function listJobOrganizationIds(): Promise<string[]> {
  // Before the migration (scoping off) there is no organizations table to
  // ask — and only NANTA exists.
  if (tenantScopingMode() === 'off') return [NANTA_ORG_ID];
  try {
    const rows = (await runUnscoped(() =>
      sequelize.query("SELECT id FROM organizations WHERE status IN ('trial', 'active', 'past_due') ORDER BY created_at", { type: 'SELECT' })
    )) as { id: string }[];
    return rows.length ? rows.map((r) => r.id) : [NANTA_ORG_ID];
  } catch (error) {
    console.error('[tenant] could not list organizations for jobs; running NANTA only.', error);
    return [NANTA_ORG_ID];
  }
}

export interface OrgJobResult<T> {
  orgId: string;
  result?: T;
  error?: string;
}

/** Runs `job` for every active organization, sequentially, isolating failures. */
export async function forEachJobOrganization<T>(label: string, job: () => Promise<T>): Promise<OrgJobResult<T>[]> {
  const out: OrgJobResult<T>[] = [];
  for (const orgId of await listJobOrganizationIds()) {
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
  return results.length === 1 && !results[0].error ? results[0].result : { organizations: results };
}
