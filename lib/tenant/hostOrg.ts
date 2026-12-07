import { sequelize } from '../db';
import { runUnscoped } from './context';
import { hostSlug } from './hostSlug';
import { NANTA_ORG_ID, type OrgStatus } from './organizations';

// The organization an incoming request's address points at — used by login,
// which runs before there is a session to say who the organization is.

export interface HostOrganization {
  id: string;
  slug: string;
  status: OrgStatus;
}

const NANTA: HostOrganization = { id: NANTA_ORG_ID, slug: 'nanta', status: 'active' };

/** null when the address names an organization that does not exist. */
export async function resolveHostOrganization(host: string | null | undefined): Promise<HostOrganization | null> {
  const slug = hostSlug(host);
  if (!slug) return NANTA;
  const rows = (await runUnscoped(() =>
    sequelize.query("SELECT id, slug, status FROM organizations WHERE slug = :slug AND status <> 'deleted'", {
      replacements: { slug },
      type: 'SELECT'
    })
  )) as HostOrganization[];
  return rows[0] ?? null;
}

/** May people of an organization in this state sign in? */
export function orgAllowsLogin(status: OrgStatus): boolean {
  // Suspended orgs keep read access (Phase 3 makes them read-only); a
  // cancelled org may still log in to export. Only deleted is refused, and
  // that is already filtered out above.
  return status !== 'deleted';
}
