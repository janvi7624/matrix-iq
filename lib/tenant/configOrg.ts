import { getTenantContext, tenantScopingMode } from './context';
import { NANTA_ORG_ID } from './organizations';
import { requestOrgId } from './requestOrg';

/**
 * The organization whose per-org settings row (app config, daily-report
 * config, Meta integration, module config…) a read or write is for: the
 * job/tenant context, else the signed-in request's org. Settings stores must
 * always filter by this — an unscoped findOne() returns an arbitrary org's
 * row, which is how Allbotix's company name ended up on NANTA's quotations.
 *
 * With neither, it depends on TENANT_SCOPING (lib/tenant/context.ts):
 *   off      NANTA, the only organization (unchanged);
 *   observe  NANTA, and the call site is logged once — every logged line is a
 *            path to fix before enforce mode;
 *   enforce  throws. Never another organization's settings by default.
 */
export async function configOrgId(label = 'settings'): Promise<string> {
  const ctx = getTenantContext();
  if (ctx?.orgId) return ctx.orgId;
  const fromRequest = await requestOrgId();
  if (fromRequest) return fromRequest;
  return missingOrgFallback(label);
}

const reported = new Set<string>();
const MAX_REPORTED = 200;

/** What to do when an organization is needed and none is known. Exported for tests. */
export function missingOrgFallback(label: string, mode = tenantScopingMode()): string {
  if (mode === 'enforce') {
    throw new Error(`Tenant scope missing: ${label} was read outside an organization context.`);
  }
  if (mode === 'observe') {
    const site = ((new Error().stack || '').split('\n').slice(2).find((l) => !l.includes('node_modules') && !/lib[\\/]tenant/.test(l)) || '').trim();
    const key = `${label}:${site}`;
    if (!reported.has(key) && reported.size < MAX_REPORTED) {
      reported.add(key);
      console.warn(`[tenant] no organization for ${label}; using NANTA (observe mode) at ${site}`);
    }
  }
  return NANTA_ORG_ID;
}
