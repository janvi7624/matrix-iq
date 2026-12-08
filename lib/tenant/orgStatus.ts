import { sequelize } from '../db';
import { runUnscoped } from './context';
import { NANTA_ORG_ID, type OrgStatus } from './organizations';

// An organization's status, read on every authenticated API call
// (lib/viewerContext.ts) so pausing or deleting an organization from the
// Platform panel also stops sessions that are already signed in — not only
// new sign-ins. Cached briefly per process; the Platform routes that change
// a status drop the entry so this process sees it at once.

const TTL_MS = 30_000;

declare global {
  var __nantaOrgStatus: Map<string, { status: OrgStatus | null; at: number }> | undefined;
}
const cache = (globalThis.__nantaOrgStatus ??= new Map());

export async function getOrgStatus(orgId: string): Promise<OrgStatus | null> {
  if (orgId === NANTA_ORG_ID) return 'active';
  const hit = cache.get(orgId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.status;
  const rows = (await runUnscoped(() =>
    sequelize.query('SELECT status FROM organizations WHERE id = :orgId', { replacements: { orgId }, type: 'SELECT' })
  )) as { status: OrgStatus }[];
  const status = rows[0]?.status ?? null;
  cache.set(orgId, { status, at: Date.now() });
  return status;
}

export function invalidateOrgStatus(orgId: string): void {
  cache.delete(orgId);
}

/** Paused (suspended) and deleted organizations can't be used; the rest can. */
export function orgIsBlocked(status: OrgStatus | null): boolean {
  return status === 'suspended' || status === 'deleted';
}
