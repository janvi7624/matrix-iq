import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import { selectAcrossDatabases } from '../infrastructure/crossDatabase';
import { activeDedicatedBundles } from '../infrastructure/databaseRouter';
import type { OrgStatus } from '../tenant/organizations';
import type { PlatformRole } from './session';
import { auditHash, storedDetails, verifyChain, type AuditContent, type ChainVerification } from './auditChain';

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
  /** Sessions issued before this are refused (migration 20261224110000). */
  sessions_revoked_at?: string | Date | null;
  /** The newest TOTP step accepted; a code at or before it is a reuse (migration 20261226100000). */
  totp_last_step?: string | number | null;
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
  await exec('UPDATE platform_users SET totp_secret = :secret, totp_enabled = false, totp_last_step = NULL, updated_at = NOW() WHERE id = :id', { id, secret });
}

/**
 * Takes TOTP step `step` for this person: true only if it is later than every
 * step they have used before. One conditional UPDATE, so of two requests with
 * the same code exactly one wins. A false means the code was already used.
 */
export async function claimPlatformTotpStep(id: string, step: number): Promise<boolean> {
  const rows = await select<{ id: string }>(
    'UPDATE platform_users SET totp_last_step = :step WHERE id = :id AND (totp_last_step IS NULL OR totp_last_step < :step) RETURNING id',
    { id, step }
  );
  return rows.length === 1;
}

export async function enablePlatformTotp(id: string): Promise<void> {
  await exec('UPDATE platform_users SET totp_enabled = true, updated_at = NOW() WHERE id = :id', { id });
}

/** Ends every Platform session (and step-up) of this person issued before now. */
export async function revokePlatformSessions(id: string): Promise<void> {
  await exec('UPDATE platform_users SET sessions_revoked_at = NOW() WHERE id = :id', { id });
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
  const row: AuditContent = {
    at: new Date().toISOString(),
    actorId: input.actorId,
    actorEmail: (input.actorEmail || '').slice(0, 255),
    organizationId: input.organizationId ?? null,
    action: input.action.slice(0, 120),
    details: storedDetails(input.details ?? {}),
    ip: (input.ip || '').slice(0, 64)
  };
  try {
    // One writer at a time extends the chain (docs/enterprise-saas-audit.md §17):
    // the lock is held until this transaction commits.
    await runUnscoped(() =>
      sequelize.transaction(async (transaction) => {
        await sequelize.query("SELECT pg_advisory_xact_lock(hashtext('platform_audit_chain'))", { transaction, type: 'SELECT' });
        const [last] = (await sequelize.query('SELECT seq, hash FROM platform_audit_logs WHERE seq IS NOT NULL ORDER BY seq DESC LIMIT 1', {
          transaction,
          type: 'SELECT'
        })) as { seq: string | number; hash: string }[];
        const seq = last ? Number(last.seq) + 1 : 1;
        const prevHash = last ? last.hash : '';
        await sequelize.query(
          `INSERT INTO platform_audit_logs (at, actor_id, actor_email, organization_id, action, details, ip, seq, prev_hash, hash)
           VALUES (CAST(:at AS timestamptz), :actorId, :actorEmail, :organizationId, :action, CAST(:details AS jsonb), :ip, :seq, :prevHash, :hash)`,
          {
            transaction,
            replacements: { ...row, details: JSON.stringify(row.details), seq, prevHash, hash: auditHash(seq, prevHash, row) }
          }
        );
      })
    );
  } catch (error) {
    console.error('[platform] audit log write failed', error instanceof Error ? error.message : error);
  }
}

/**
 * Re-checks the whole audit chain, oldest first, in batches. Rows written
 * before the chain existed (seq NULL) are counted, not checked.
 */
/** The newest chained audit entry, as a checkpoint, or null when there is none. */
export async function platformAuditHead(): Promise<{ seq: number; hash: string } | null> {
  const rows = await select<{ seq: string; hash: string }>('SELECT seq, hash FROM platform_audit_logs WHERE seq IS NOT NULL ORDER BY seq DESC LIMIT 1');
  return rows[0] ? { seq: Number(rows[0].seq), hash: rows[0].hash } : null;
}

/**
 * Re-checks the whole chain. With a `checkpoint` saved earlier outside the
 * database (lib/platform/auditCheckpoint.ts), it also fails when that entry
 * is gone or different — the one tampering the chain alone can't show:
 * entries cut off the end.
 */
export async function verifyPlatformAudit(batch = 2000, checkpoint: { seq: number; hash: string } | null = null): Promise<ChainVerification & { unchained: number }> {
  const result = await verifyWholeChain(batch);
  if (!result.ok || !checkpoint) return result;
  const [row] = await select<{ hash: string }>('SELECT hash FROM platform_audit_logs WHERE seq = :seq', { seq: checkpoint.seq });
  if (!row) {
    const end = result.head ? `the log now ends at entry ${result.head.seq}` : 'the log has no chained entries';
    return { ...result, ok: false, firstBreak: { seq: checkpoint.seq, reason: `is missing: ${end}, before the saved checkpoint (entries were removed from the end)` } };
  }
  if (row.hash !== checkpoint.hash) {
    return { ...result, ok: false, firstBreak: { seq: checkpoint.seq, reason: 'does not match the saved checkpoint (the log was cut back and rewritten from there)' } };
  }
  return result;
}

async function verifyWholeChain(batch: number): Promise<ChainVerification & { unchained: number }> {
  const [{ n }] = await select<{ n: string }>('SELECT COUNT(*)::bigint AS n FROM platform_audit_logs WHERE seq IS NULL');
  let from: { seq: number; hash: string } | null = null;
  let checked = 0;
  for (;;) {
    const rows = await select<{ seq: string; prev_hash: string; hash: string; at: Date | string; actor_id: string | null; actor_email: string; organization_id: string | null; action: string; details: unknown; ip: string }>(
      `SELECT seq, prev_hash, hash, at, actor_id, actor_email, organization_id, action, details, ip FROM platform_audit_logs
       WHERE seq IS NOT NULL AND seq > :after ORDER BY seq LIMIT :batch`,
      { after: from?.seq ?? 0, batch }
    );
    const result = verifyChain(
      rows.map((r) => ({
        seq: Number(r.seq),
        prevHash: r.prev_hash ?? '',
        hash: r.hash ?? '',
        at: r.at instanceof Date ? r.at.toISOString() : String(r.at),
        actorId: r.actor_id,
        actorEmail: r.actor_email,
        organizationId: r.organization_id,
        action: r.action,
        details: r.details,
        ip: r.ip
      })),
      from
    );
    checked += result.checked;
    if (!result.ok) return { ...result, checked, unchained: Number(n) };
    from = result.head;
    if (rows.length < batch) return { ok: true, checked, head: from, firstBreak: null, unchained: Number(n) };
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
  /** The one-time installation charge that was agreed (lib/platform/installationCharge.ts AgreedInstallation). */
  installation?: unknown;
  gstin?: string;
  address?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  /** Last day of the subscription, yyyy-mm-dd; absent = no end date (lib/platform/serviceLifecycle.ts). */
  subscriptionEndsOn?: string;
  /** What the admins were told about a trial or subscription that ended (ServiceNotice). */
  serviceNotice?: unknown;
  /** The status a paused organization goes back to when resumed. */
  pausedFrom?: string;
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
  return withLiveUserCounts(await select<OrganizationRow>(`SELECT ${ORG_COLUMNS} FROM organizations o WHERE ${where} ORDER BY o.created_at`));
}

export async function findOrganization(id: string): Promise<OrganizationRow | null> {
  const rows = await withLiveUserCounts(await select<OrganizationRow>(`SELECT ${ORG_COLUMNS} FROM organizations o WHERE o.id = :id`, { id }));
  return rows[0] ?? null;
}

/**
 * user_count above is read from the shared database. For an organization now
 * served by its own database that is the retained old copy, so its count is
 * read from its own database instead (docs/enterprise-saas-audit.md §14).
 * No dedicated organizations (the default): nothing extra runs.
 */
async function withLiveUserCounts(rows: OrganizationRow[]): Promise<OrganizationRow[]> {
  const dedicated = await activeDedicatedBundles().catch(() => []);
  const ids = new Set(dedicated.map((d) => d.orgId));
  if (!rows.some((r) => ids.has(r.id))) return rows;
  const { rows: counts } = await selectAcrossDatabases<{ org: string; n: number }>(
    `SELECT organization_id::text AS org, COUNT(*)::int AS n FROM users
      WHERE organization_id IN (:ids) AND "deletedAt" IS NULL AND status <> 'inactive' GROUP BY 1`,
    { ids: [...ids] },
    (r) => r.org
  );
  const byOrg = new Map(counts.map((c) => [c.org, Number(c.n)]));
  return rows.map((r) => (ids.has(r.id) ? { ...r, user_count: byOrg.get(r.id) ?? 0 } : r));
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

/**
 * Pause or resume. A paused trial resumes as a trial, so pausing never turns
 * it into an organization without an end date.
 */
export async function setOrganizationStatus(id: string, status: 'active' | 'suspended'): Promise<void> {
  await exec(
    status === 'suspended'
      ? `UPDATE organizations SET status = 'suspended', updated_at = NOW(),
           profile = COALESCE(profile, '{}'::jsonb) || jsonb_build_object('pausedFrom', status)
         WHERE id = :id AND status <> 'suspended'`
      : `UPDATE organizations SET updated_at = NOW(),
           status = CASE WHEN status IN ('suspended', 'trial') AND COALESCE(profile->>'pausedFrom', status) = 'trial' THEN 'trial' ELSE 'active' END,
           profile = COALESCE(profile, '{}'::jsonb) - 'pausedFrom'
         WHERE id = :id`,
    { id }
  );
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
