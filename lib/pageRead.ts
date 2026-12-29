import { coalesce } from './inflight';
import { getTenantContext } from './tenant/context';
import { requestOrgId } from './tenant/requestOrg';

/**
 * One read for requests that a page makes at the same moment. Opening the main
 * page asks for the menu, the figures and the quick actions together, and each
 * loaded the same demo, challan, travel and marketing lists for itself.
 *
 * Shared only while the read is running (lib/inflight.ts): nothing is kept.
 * For counts and figures only. A list screen must keep calling its store
 * directly: joining a read that began before its own save would show the list
 * without the record just saved.
 *
 * `who` must name everything the result depends on besides the organization:
 * the user, or 'all' only when the read ignores who is asking.
 */
export async function pageRead<T>(name: string, who: string, load: () => Promise<T>): Promise<T> {
  const org = getTenantContext()?.orgId || (await requestOrgId());
  return org ? coalesce(`page:${org}:${name}:${who}`, load) : load();
}
