import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import type { OrgStatus } from '../tenant/organizations';
import type { PlatformRole } from './session';

// Platform data: platform_users, platform_audit_logs and the organizations
// table (all global — db/migrations/20261205100000 and 20261207100000).
// Hand-written SQL against global tables, plus cross-organization reads of
// tenant tables (user counts) done explicitly inside runUnscoped. Server only.

export interface PlatformUser {
  id: string;
  email: string;
  name: string;
  platform_role: PlatformRole;
  password_hash: string;
  totp_secret: string | null;
  totp_enabled: boolean;
  status: 'active' | 'inactive';
  last_login_at: string | null;
}

async function select<T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: 'SELECT' }))) as T[];
}

async function exec(sql: string, replacements: Record<string, unknown> = {}): Promise<void> {
  await runUnscoped(() => sequelize.query(sql, { replacements }));
}

// ---------- platform users ----------

export async function findPlatformUserByEmail(email: string): Promise<PlatformUser | null> {
  const rows = await select<PlatformUser>('SELECT * FROM platform_users WHERE lower(email) = lower(:email)', { email: email.trim() });
  return rows[0] ?? null;
}

export async function findPlatformUserById(id: string): Promise<PlatformUser | null> {
  const rows = await select<PlatformUser>('SELECT * FROM platform_users WHERE id = :id', { id });
  return rows[0] ?? null;
}

export async function setPlatformTotpSecret(id: string, secret: string): Promise<void> {
  await exec('UPDATE platform_users SET totp_secret = :secret, totp_enabled = false, updated_at = NOW() WHERE id = :id', { id, secret });
}

export async function enablePlatformTotp(id: string): Promise<void> {
  await exec('UPDATE platform_users SET totp_enabled = true, updated_at = NOW() WHERE id = :id', { id });
}

export async function touchPlatformLogin(id: string): Promise<void> {
  await exec('UPDATE platform_users SET last_login_at = NOW() WHERE id = :id', { id });
}

// ---------- audit ----------

export async function logPlatformAction(input: {
  actorId: string | null;
  actorEmail: string;
  action: string;
  organizationId?: string | null;
  details?: Record<string, unknown>;
  ip?: string;
}): Promise<void> {
  try {
    await exec(
      `INSERT INTO platform_audit_logs (actor_id, actor_email, organization_id, action, details, ip)
       VALUES (:actorId, :actorEmail, :organizationId, :action, CAST(:details AS jsonb), :ip)`,
      {
        actorId: input.actorId,
        actorEmail: input.actorEmail,
        organizationId: input.organizationId ?? null,
        action: input.action.slice(0, 120),
        details: JSON.stringify(input.details ?? {}),
        ip: (input.ip || '').slice(0, 64)
      }
    );
  } catch (error) {
    console.error('[platform] audit log write failed', error);
  }
}

export interface PlatformAuditEntry {
  id: string;
  at: string;
  actor_email: string;
  action: string;
  details: Record<string, unknown>;
}

export async function listPlatformAudit(organizationId?: string, limit = 50): Promise<PlatformAuditEntry[]> {
  return organizationId
    ? select<PlatformAuditEntry>('SELECT id, at, actor_email, action, details FROM platform_audit_logs WHERE organization_id = :organizationId ORDER BY at DESC LIMIT :limit', { organizationId, limit })
    : select<PlatformAuditEntry>('SELECT id, at, actor_email, action, details FROM platform_audit_logs ORDER BY at DESC LIMIT :limit', { limit });
}

// ---------- organizations ----------

export interface OrganizationProfile {
  /** A plan id, or 'custom' (then `custom` holds its terms). */
  plan?: string;
  /** A plan made for this organization (lib/platform/pricingShared.ts OrgCustomPlan). */
  custom?: unknown;
  /** Features paid for on top of the plan (OrgAddOn[]). */
  addOns?: unknown;
  gstin?: string;
  address?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  /** Set by "Delete organization" (softDeleteOrganization) — absent on failed sign-ups, which are also status 'deleted'. */
  deleted?: { at: string; by: string; slug: string };
}

export interface OrganizationRow {
  id: string;
  slug: string;
  name: string;
  legal_name: string;
  status: OrgStatus;
  custom_domain: string | null;
  trial_ends_at: string | null;
  profile: OrganizationProfile;
  created_at: string;
  user_count: number;
}

const ORG_COLUMNS = `o.id, o.slug, o.name, o.legal_name, o.status, o.custom_domain, o.trial_ends_at, o.profile, o.created_at,
  (SELECT COUNT(*)::int FROM users u WHERE u.organization_id = o.id AND u."deletedAt" IS NULL AND u.status <> 'inactive') AS user_count`;

/**
 * Every organization in use. includeDeleted adds the ones deleted from the
 * Platform panel (shown greyed out on the Organizations list and named in the
 * audit log) — never half-made sign-ups, which carry no profile.deleted.
 */
export async function listOrganizations(options: { includeDeleted?: boolean } = {}): Promise<OrganizationRow[]> {
  // Deleted before profile.deleted existed: the slug was renamed "<slug>-deleted-<id>".
  const where = options.includeDeleted
    ? "o.status <> 'deleted' OR o.profile->'deleted' IS NOT NULL OR o.slug LIKE '%-deleted-%'"
    : "o.status <> 'deleted'";
  return select<OrganizationRow>(`SELECT ${ORG_COLUMNS} FROM organizations o WHERE ${where} ORDER BY o.created_at`);
}

export async function findOrganization(id: string): Promise<OrganizationRow | null> {
  const rows = await select<OrganizationRow>(`SELECT ${ORG_COLUMNS} FROM organizations o WHERE o.id = :id`, { id });
  return rows[0] ?? null;
}

export async function organizationSlugTaken(slug: string): Promise<boolean> {
  const rows = await select<{ id: string }>('SELECT id FROM organizations WHERE slug = :slug', { slug });
  return rows.length > 0;
}

export async function insertOrganization(input: {
  slug: string;
  name: string;
  legalName: string;
  status: OrgStatus;
  trialEndsAt: string | null;
  profile: OrganizationProfile;
}): Promise<string> {
  const rows = await select<{ id: string }>(
    `INSERT INTO organizations (slug, name, legal_name, status, trial_ends_at, profile)
     VALUES (:slug, :name, :legalName, :status, :trialEndsAt, CAST(:profile AS jsonb)) RETURNING id`,
    { ...input, profile: JSON.stringify(input.profile) }
  );
  return rows[0].id;
}

export async function setOrganizationStatus(id: string, status: OrgStatus): Promise<void> {
  await exec('UPDATE organizations SET status = :status, updated_at = NOW() WHERE id = :id', { id, status });
}

/**
 * Undo a half-made organization (createOrganization failed part-way). Rows it
 * already seeded reference it, so it can't be deleted outright: it is marked
 * deleted (nothing can sign in to it) and its slug is freed for a retry.
 */
export async function abandonOrganization(id: string): Promise<void> {
  await exec(
    "UPDATE organizations SET status = 'deleted', slug = left(slug, 20) || '-failed-' || left(id::text, 8), updated_at = NOW() WHERE id = :id",
    { id }
  );
}

/**
 * "Delete organization" from the Platform panel. Soft: every row it owns
 * stays (and can be recovered by support), but it disappears from the list,
 * nobody can sign in or keep using a session (lib/tenant/orgStatus.ts), and
 * its short name is freed so a new organization may take it.
 */
export async function softDeleteOrganization(id: string, deletedBy: string): Promise<void> {
  // profile.deleted keeps when, who and the original short name (the slug
  // column itself is renamed to free it), and marks this as a real deletion.
  await exec(
    `UPDATE organizations
        SET status = 'deleted',
            profile = jsonb_set(COALESCE(profile, '{}'::jsonb), '{deleted}', jsonb_build_object('at', NOW(), 'by', CAST(:deletedBy AS text), 'slug', slug), true),
            slug = left(slug, 20) || '-deleted-' || left(id::text, 8),
            updated_at = NOW()
      WHERE id = :id`,
    { id, deletedBy }
  );
}

/** Replaces profile.branding (lib/orgBrandingShared.ts OrgBrandingInput); other profile keys are kept. */
export async function setOrganizationBranding(id: string, branding: Record<string, unknown>): Promise<void> {
  await exec(
    "UPDATE organizations SET profile = jsonb_set(COALESCE(profile, '{}'::jsonb), '{branding}', CAST(:branding AS jsonb), true), updated_at = NOW() WHERE id = :id",
    { id, branding: JSON.stringify(branding) }
  );
}

/** Updates the display name / legal name columns shown across the platform. */
export async function setOrganizationNames(id: string, name: string, legalName: string): Promise<void> {
  await exec('UPDATE organizations SET name = :name, legal_name = :legalName, updated_at = NOW() WHERE id = :id', { id, name, legalName });
}

/**
 * "Edit organization": name, legal name and the company / contact details in
 * profile. Other profile keys (plan, branding) are kept.
 */
export async function updateOrganizationDetails(
  id: string,
  input: { name: string; legalName: string; profile: Pick<OrganizationProfile, 'gstin' | 'address' | 'contactName' | 'contactEmail' | 'contactPhone'> }
): Promise<void> {
  await exec(
    `UPDATE organizations
       SET name = :name, legal_name = :legalName,
           profile = COALESCE(profile, '{}'::jsonb) || CAST(:profile AS jsonb),
           updated_at = NOW()
     WHERE id = :id`,
    { id, name: input.name, legalName: input.legalName, profile: JSON.stringify(input.profile) }
  );
}

export async function listPlatformAuditWithOrg(limit = 300): Promise<(PlatformAuditEntry & { organization_id: string | null; ip: string })[]> {
  return select('SELECT id, at, actor_email, action, details, organization_id, ip FROM platform_audit_logs ORDER BY at DESC LIMIT :limit', { limit });
}

/** The short name an organization had before it was deleted (its slug column is renamed to free it). */
export function originalSlug(org: Pick<OrganizationRow, 'slug' | 'profile'>): string {
  return org.profile?.deleted?.slug || org.slug.replace(/-deleted-[0-9a-f]{8}$/, '');
}
