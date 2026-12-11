import { getTenantContext } from './context';
import { NANTA_ORG_ID } from './organizations';
import { requestOrgId } from './requestOrg';

/**
 * The organization whose per-org settings row (app config, daily-report
 * config, Meta integration…) a read or write is for: the job/tenant context,
 * else the signed-in request's org, else NANTA. Settings stores must always
 * filter by this — an unscoped findOne() returns an arbitrary org's row, which
 * is how Allbotix's company name ended up on NANTA's quotations.
 */
export async function configOrgId(): Promise<string> {
  const ctx = getTenantContext();
  if (ctx?.orgId) return ctx.orgId;
  return (await requestOrgId()) || NANTA_ORG_ID;
}
