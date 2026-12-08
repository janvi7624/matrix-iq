import { sequelize } from '../db';
import { getTenantContext, runUnscoped } from './context';
import { hostSlug } from './hostSlug';
import { NANTA_ORG_ID, type OrgStatus } from './organizations';
import { requestOrgId } from './requestOrg';

// Every organization signs in at the same MatrixIQ address; the username says
// which organization a person belongs to:
//
//   NANTA (the home organization)   janvi.thummar, admin      — unchanged
//   any other organization          allbotix.admin, allbotix.ravi
//
// i.e. "<org short name>.<name>". The part before the first dot is looked up
// as an organization's short name; no match means NANTA. Two guards keep that
// unambiguous: an organization can't take a short name that starts an
// existing NANTA username (createOrganization), and NANTA can't create a
// username that starts with another organization's short name (createUser).

export interface LoginOrganization {
  id: string;
  slug: string;
  status: OrgStatus;
}

const NANTA: LoginOrganization = { id: NANTA_ORG_ID, slug: 'nanta', status: 'active' };

/** "allbotix" -> "allbotix." */
export function orgUsernamePrefix(slug: string): string {
  return `${slug.toLowerCase()}.`;
}

/** Pure: adds "<slug>." unless the username already starts with it. NANTA (null slug) is left alone. */
export function applyOrgPrefix(username: string, slug: string | null): string {
  const clean = username.trim();
  if (!slug || slug === 'nanta') return clean;
  const prefix = orgUsernamePrefix(slug);
  return clean.toLowerCase().startsWith(prefix) ? clean : `${prefix}${clean}`;
}

/** Pure: the organization short name a username names ("allbotix.ravi" -> "allbotix"), or null. */
export function usernameOrgSlug(username: string): string | null {
  const dot = username.indexOf('.');
  if (dot < 1) return null;
  return username.slice(0, dot).trim().toLowerCase() || null;
}

async function findOrgBySlug(slug: string): Promise<LoginOrganization | null> {
  const rows = (await runUnscoped(() =>
    sequelize.query("SELECT id, slug, status FROM organizations WHERE slug = :slug AND status <> 'deleted'", { replacements: { slug }, type: 'SELECT' })
  )) as LoginOrganization[];
  return rows[0] ?? null;
}

/**
 * The organization a sign-in is for. An organization's own address
 * (acme.<PLATFORM_BASE_DOMAIN>, if that is ever used) still wins; on the
 * shared address the username decides. null: the address names an
 * organization that doesn't exist.
 */
export async function resolveLoginOrganization(username: string, host: string | null | undefined): Promise<LoginOrganization | null> {
  const fromHost = hostSlug(host);
  if (fromHost) return findOrgBySlug(fromHost);
  const slug = usernameOrgSlug(username);
  if (!slug || slug === 'nanta') return NANTA;
  return (await findOrgBySlug(slug)) ?? NANTA;
}

declare global {
  var __nantaOrgSlugs: Map<string, string> | undefined;
}
const slugCache = (globalThis.__nantaOrgSlugs ??= new Map<string, string>());

async function orgSlugById(orgId: string): Promise<string | null> {
  const hit = slugCache.get(orgId);
  if (hit) return hit;
  const rows = (await runUnscoped(() =>
    sequelize.query('SELECT slug FROM organizations WHERE id = :orgId', { replacements: { orgId }, type: 'SELECT' })
  )) as { slug: string }[];
  const slug = rows[0]?.slug ?? null;
  // A short name never changes once set, so it can be kept for the process.
  if (slug) slugCache.set(orgId, slug);
  return slug;
}

/** The short name of the organization the current work belongs to; null for NANTA or when unknown. */
export async function currentOrgSlugForUsernames(): Promise<string | null> {
  const ctx = getTenantContext();
  const orgId = (!ctx?.unscoped && ctx?.orgId) || (await requestOrgId().catch(() => null));
  if (!orgId || orgId === NANTA_ORG_ID) return null;
  return orgSlugById(orgId);
}

/** Is `username` reserved for another organization (its first part is another org's short name)? */
export async function usernameBelongsToAnotherOrg(username: string, ownSlug: string | null): Promise<boolean> {
  const slug = usernameOrgSlug(username);
  if (!slug || slug === (ownSlug ?? 'nanta')) return false;
  return (await findOrgBySlug(slug)) !== null;
}

/** Does any NANTA username start with "<slug>." (so the short name would be ambiguous)? */
export async function slugClashesWithNantaUsernames(slug: string): Promise<string | null> {
  const rows = (await runUnscoped(() =>
    sequelize.query('SELECT username FROM users WHERE organization_id = :nanta AND lower(username) LIKE :pattern LIMIT 1', {
      replacements: { nanta: NANTA_ORG_ID, pattern: `${slug.toLowerCase().replace(/[%_\\]/g, '\\$&')}.%` },
      type: 'SELECT'
    })
  )) as { username: string }[];
  return rows[0]?.username ?? null;
}
