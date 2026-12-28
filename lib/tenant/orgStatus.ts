import { sequelize } from '../db';
import { serviceState, type ServiceOrg, type ServiceState } from '../platform/serviceLifecycle';
import { runUnscoped } from './context';
import { NANTA_ORG_ID, type OrgStatus } from './organizations';

// An organization's status, read on every authenticated API call
// (lib/viewerContext.ts, and the 'organization-service' gate in lib/db.ts) so
// pausing or deleting an organization from the Platform panel also stops
// sessions that are already signed in — not only new sign-ins. Cached briefly
// per process; the Platform routes that change a status drop the entry so
// this process sees it at once.
//
// An organization whose trial or subscription ended and whose 7 days of grace
// are over reads as 'suspended' here: every caller already refuses that. Its
// stored status doesn't change (lib/platform/serviceLifecycle.ts).

const TTL_MS = 30_000;

declare global {
  var __nantaOrgStatus: Map<string, { org: ServiceOrg | null; at: number }> | undefined;
}
const cache = (globalThis.__nantaOrgStatus ??= new Map());

async function readOrg(orgId: string): Promise<ServiceOrg | null> {
  const hit = cache.get(orgId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.org;
  const rows = (await runUnscoped(() =>
    sequelize.query('SELECT id, status, trial_ends_at, profile FROM organizations WHERE id = :orgId', { replacements: { orgId }, type: 'SELECT' })
  )) as ServiceOrg[];
  const org = rows[0] ?? null;
  cache.set(orgId, { org, at: Date.now() });
  return org;
}

export async function getOrgStatus(orgId: string): Promise<OrgStatus | null> {
  if (orgId === NANTA_ORG_ID) return 'active';
  const org = await readOrg(orgId);
  if (!org) return null;
  return serviceState(org, new Date()).phase === 'stopped' ? 'suspended' : org.status;
}

/** Where the organization is in its trial or subscription; null for the home organization or an unknown one. */
export async function getOrgServiceState(orgId: string): Promise<ServiceState | null> {
  if (orgId === NANTA_ORG_ID) return null;
  const org = await readOrg(orgId);
  return org && serviceState(org, new Date());
}

export function invalidateOrgStatus(orgId: string): void {
  cache.delete(orgId);
}

/** Paused (suspended) and deleted organizations can't be used; the rest can. */
export function orgIsBlocked(status: OrgStatus | null): boolean {
  return status === 'suspended' || status === 'deleted';
}
