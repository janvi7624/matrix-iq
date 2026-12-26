import { QueryTypes, type Transaction } from 'sequelize';
import { db, sequelize } from '../db';
import { createInteraction } from '../ai/leadConversationStore';
import type { NormalisedProspect, ProspectStatus } from './prospectInput';
import type { CatalogueProduct, PitchStatus } from './intelligence';
import { NOT_NOW_PAUSE_DAYS, REPLY_LABEL, type LoggedReply, type ReplyOutcome } from './reply';
import { MAX_CONTACTS_PER_PROSPECT, type ContactInput, type ContactSource, type EmailStatus } from './contactInput';

// AI Client Acquisition — database access (tables from migration
// 20261211190000-create-acquisition-mvp.js; contacts from
// 20270101100000-acquisition-contacts.js).
//
// ISOLATION RULE: every statement in this file filters or stamps
// organization_id from the `org` argument, explicitly. It does not rely on
// the model-level tenant hooks (TENANT_SCOPING may be 'observe', which only
// logs). Routes obtain `org` from the request session (lib/acquisition/
// context.ts), never from the request body.

type Row = Record<string, unknown>;

async function select<T = Row>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<T[]> {
  return (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction })) as T[];
}

async function exec(sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<void> {
  await sequelize.query(sql, { replacements, transaction });
}

export interface ProspectRow {
  id: string;
  company_name: string;
  website: string;
  website_domain: string;
  industry: string;
  city: string;
  country: string;
  company_size: string;
  notes: string;
  source: 'manual' | 'csv' | 'sample' | 'client_master' | 'discovery';
  is_sample: boolean;
  client_key: string | null;
  client_context: Record<string, unknown> | null;
  status: ProspectStatus;
  converted_lead_id: string | null;
  converted_at: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
  score_value?: number | null;
  score_band?: string | null;
}

const PROSPECT_COLUMNS = `p.id, p.company_name, p.website, p.website_domain, p.industry, p.city, p.country, p.company_size,
  p.notes, p.source, p.is_sample, p.client_key, p.client_context, p.status, p.converted_lead_id, p.converted_at, p.created_at, p.updated_at,
  u.name AS created_by_name`;

export async function listProspects(org: string, filters: { q?: string; status?: string }): Promise<ProspectRow[]> {
  // Rows flagged is_sample came from the retired demo-data button; they are
  // hidden everywhere (list, detail, summary) rather than deleted.
  const where: string[] = ['p.organization_id = :org', 'p.deleted_at IS NULL', 'NOT p.is_sample'];
  const r: Record<string, unknown> = { org };
  if (filters.q) {
    where.push(`(p.company_name ILIKE :q OR p.industry ILIKE :q OR p.city ILIKE :q OR p.website_domain ILIKE :q)`);
    r.q = `%${filters.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  }
  if (filters.status) {
    where.push('p.status = :status');
    r.status = filters.status;
  }
  return select<ProspectRow>(
    `SELECT ${PROSPECT_COLUMNS},
            (s.payload->>'value')::int AS score_value, s.payload->>'band' AS score_band
       FROM acquisition_prospects p
       LEFT JOIN users u ON u.id = p.created_by_id
       LEFT JOIN acquisition_insights s ON s.prospect_id = p.id AND s.kind = 'score' AND s.is_current AND s.organization_id = p.organization_id
      WHERE ${where.join(' AND ')}
      ORDER BY p.created_at DESC
      LIMIT 500`,
    r
  );
}

export async function getProspect(org: string, id: string, transaction?: Transaction, forUpdate = false): Promise<ProspectRow | null> {
  const rows = await select<ProspectRow>(
    `SELECT ${PROSPECT_COLUMNS} FROM acquisition_prospects p LEFT JOIN users u ON u.id = p.created_by_id
      WHERE p.organization_id = :org AND p.id = :id AND p.deleted_at IS NULL AND NOT p.is_sample ${forUpdate ? 'FOR UPDATE OF p' : ''}`,
    { org, id },
    transaction
  );
  return rows[0] ?? null;
}

export async function existingKeys(org: string): Promise<{ companyKeys: Set<string>; domains: Set<string> }> {
  const rows = await select<{ company_key: string; website_domain: string }>(
    'SELECT company_key, website_domain FROM acquisition_prospects WHERE organization_id = :org AND deleted_at IS NULL',
    { org }
  );
  return {
    companyKeys: new Set(rows.map((r) => r.company_key)),
    domains: new Set(rows.map((r) => r.website_domain).filter(Boolean))
  };
}

export async function createBatch(org: string, userId: string, filename: string, counts: { total: number; created: number; duplicate: number; invalid: number }, transaction: Transaction): Promise<string> {
  const rows = await select<{ id: string }>(
    `INSERT INTO acquisition_import_batches (organization_id, filename, total_rows, created_count, duplicate_count, invalid_count, created_by_id)
     VALUES (:org, :filename, :total, :created, :duplicate, :invalid, :userId) RETURNING id`,
    { org, filename: filename.slice(0, 200), userId, ...counts },
    transaction
  );
  return rows[0].id;
}

export async function setBatchCounts(org: string, batchId: string, created: number, duplicate: number, transaction: Transaction): Promise<void> {
  await exec(
    'UPDATE acquisition_import_batches SET created_count = :created, duplicate_count = :duplicate WHERE organization_id = :org AND id = :batchId',
    { org, batchId, created, duplicate },
    transaction
  );
}

/**
 * Inserts one prospect. Returns null when it collides with an existing
 * company name or website in this organisation (unique indexes) — a
 * concurrent duplicate is reported as a duplicate, not an error.
 */
export async function insertProspect(
  org: string,
  userId: string,
  p: NormalisedProspect,
  source: 'manual' | 'csv' | 'discovery',
  batchId: string | null,
  transaction?: Transaction
): Promise<string | null> {
  const rows = await select<{ id: string }>(
    `INSERT INTO acquisition_prospects (organization_id, company_name, company_key, website, website_domain, industry, city, country,
        company_size, notes, source, is_sample, import_batch_id, created_by_id)
     VALUES (:org, :companyName, :companyKey, :website, :websiteDomain, :industry, :city, :country, :companySize, :notes,
        :source, false, :batchId, :userId)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    { org, userId, ...p, source, batchId },
    transaction
  );
  return rows[0]?.id ?? null;
}

/**
 * Inserts a prospect for an existing client picked from Client Master.
 * clientContext is the company-level snapshot (no contacts). Returns null when
 * the company name or client is already a prospect in this organisation.
 */
export async function insertClientProspect(
  org: string,
  userId: string,
  p: NormalisedProspect,
  clientKey: string,
  clientContext: Record<string, unknown>
): Promise<string | null> {
  const rows = await select<{ id: string }>(
    `INSERT INTO acquisition_prospects (organization_id, company_name, company_key, website, website_domain, industry, city, country,
        company_size, notes, source, is_sample, client_key, client_context, created_by_id)
     VALUES (:org, :companyName, :companyKey, :website, :websiteDomain, :industry, :city, :country, :companySize, :notes,
        'client_master', false, :clientKey, CAST(:clientContext AS jsonb), :userId)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    { org, userId, ...p, clientKey, clientContext: JSON.stringify(clientContext) }
  );
  return rows[0]?.id ?? null;
}

/** includeDeleted: a client someone deleted is still "taken" for the automatic cross-sell, but may be picked again by hand. */
export async function prospectClientKeys(org: string, includeDeleted = false): Promise<Set<string>> {
  const rows = await select<{ client_key: string }>(
    `SELECT client_key FROM acquisition_prospects WHERE organization_id = :org AND client_key IS NOT NULL ${includeDeleted ? '' : 'AND deleted_at IS NULL'}`,
    { org }
  );
  return new Set(rows.map((r) => r.client_key));
}

export async function updateProspect(org: string, id: string, p: NormalisedProspect): Promise<'ok' | 'not_found' | 'duplicate'> {
  try {
    const rows = await select<{ id: string }>(
      `UPDATE acquisition_prospects SET company_name = :companyName, company_key = :companyKey, website = :website,
          website_domain = :websiteDomain, industry = :industry, city = :city, country = :country, company_size = :companySize,
          notes = :notes, updated_at = now()
        WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id`,
      { org, id, ...p }
    );
    return rows.length ? 'ok' : 'not_found';
  } catch (error) {
    if ((error as { name?: string }).name === 'SequelizeUniqueConstraintError' || (error as { parent?: { code?: string } }).parent?.code === '23505') return 'duplicate';
    throw error;
  }
}

export async function deleteProspect(org: string, id: string): Promise<boolean> {
  const rows = await select<{ id: string }>('UPDATE acquisition_prospects SET deleted_at = now() WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id', { org, id });
  return rows.length > 0;
}

export async function setProspectStatus(org: string, id: string, status: ProspectStatus, transaction?: Transaction): Promise<void> {
  await exec(
    `UPDATE acquisition_prospects SET status = :status, updated_at = now()
      WHERE organization_id = :org AND id = :id AND deleted_at IS NULL AND status <> 'converted'`,
    { org, id, status },
    transaction
  );
}

// ---------- Contacts (personal data — never sent to the AI, never put in audit remarks) ----------

export interface ContactRow {
  id: string;
  name: string;
  designation: string;
  email: string;
  email_status: EmailStatus;
  phone: string;
  source: ContactSource;
  created_at: string;
}

/** True when the contacts migration has not been run on this database yet. */
export function isContactsTableMissing(error: unknown): boolean {
  const e = error as { parent?: { code?: string }; original?: { code?: string } } | null;
  return (e?.parent?.code ?? e?.original?.code) === '42P01';
}

function isUniqueViolation(error: unknown): boolean {
  const e = error as { name?: string; parent?: { code?: string } } | null;
  return e?.name === 'SequelizeUniqueConstraintError' || e?.parent?.code === '23505';
}

/** null = the contacts table does not exist here yet; the rest of the module keeps working without it. */
export async function listContacts(org: string, prospectId: string): Promise<ContactRow[] | null> {
  try {
    return await select<ContactRow>(
      `SELECT id, name, designation, email, email_status, phone, source, created_at
         FROM acquisition_contacts
        WHERE organization_id = :org AND prospect_id = :prospectId AND deleted_at IS NULL
        ORDER BY slot`,
      { org, prospectId }
    );
  } catch (error) {
    if (isContactsTableMissing(error)) return null;
    throw error;
  }
}

export type AddContactResult = { ok: true; id: string } | { ok: false; reason: 'not_found' | 'full' | 'duplicate' };

export async function addContact(
  org: string,
  userId: string,
  prospectId: string,
  c: ContactInput,
  source: ContactSource,
  transaction?: Transaction
): Promise<AddContactResult> {
  const run = async (t: Transaction): Promise<AddContactResult> => {
    // Locking the prospect serialises slot numbering; the unique index backs it up.
    if (!(await getProspect(org, prospectId, t, true))) return { ok: false, reason: 'not_found' };
    const taken = (await select<{ slot: number }>(
      'SELECT slot FROM acquisition_contacts WHERE organization_id = :org AND prospect_id = :prospectId AND deleted_at IS NULL',
      { org, prospectId },
      t
    )).map((r) => Number(r.slot));
    const slot = Array.from({ length: MAX_CONTACTS_PER_PROSPECT }, (_, i) => i + 1).find((n) => !taken.includes(n));
    if (!slot) return { ok: false, reason: 'full' };
    const rows = await select<{ id: string }>(
      `INSERT INTO acquisition_contacts (organization_id, prospect_id, slot, name, designation, email, phone, source, created_by_id)
       VALUES (:org, :prospectId, :slot, :name, :designation, :email, :phone, :source, :userId)
       ON CONFLICT DO NOTHING RETURNING id`,
      { org, prospectId, slot, userId, source, ...c },
      t
    );
    return rows[0] ? { ok: true, id: rows[0].id } : { ok: false, reason: 'duplicate' };
  };
  return transaction ? run(transaction) : sequelize.transaction(run);
}

/** A changed address goes back to 'unchecked': the old verdict was about another mailbox. */
export async function updateContact(org: string, prospectId: string, contactId: string, c: ContactInput): Promise<'ok' | 'not_found' | 'duplicate'> {
  try {
    const rows = await select<{ id: string }>(
      `UPDATE acquisition_contacts SET name = :name, designation = :designation, phone = :phone, email = :email,
              email_status = CASE WHEN email = :email THEN email_status ELSE 'unchecked' END, updated_at = now()
        WHERE organization_id = :org AND prospect_id = :prospectId AND id = :contactId AND deleted_at IS NULL RETURNING id`,
      { org, prospectId, contactId, ...c }
    );
    return rows.length ? 'ok' : 'not_found';
  } catch (error) {
    if (isUniqueViolation(error)) return 'duplicate';
    throw error;
  }
}

/** Audit action written before each paid email check; the daily limit counts these. */
export const EMAIL_CHECK_ACTION = 'Contact email check';

/**
 * Takes one of the day's paid checks; false when they are used up. Counted and
 * written under a per-organisation lock, so parallel clicks cannot run past the
 * limit, and a failed write stops the check instead of making it free.
 */
export async function takeEmailCheck(org: string, prospectId: string, limit: number, actor: { userId: string; username: string; role: string; ip: string }): Promise<boolean> {
  return sequelize.transaction(async (t) => {
    await select("SELECT pg_advisory_xact_lock(hashtext('acquisition_email_check'), hashtext(:org))", { org }, t);
    if ((await emailChecksToday(org, t)) >= limit) return false;
    await db.AuditLog.create({
      at: new Date(), by: actor.username, actor_id: actor.userId, role: actor.role, entity_type: 'acquisition_prospect', entity_id: prospectId,
      action: EMAIL_CHECK_ACTION, previous_status: '', new_status: '', remarks: '', ip: actor.ip
    } as never, { transaction: t });
    return true;
  });
}

async function emailChecksToday(org: string, transaction?: Transaction): Promise<number> {
  const [row] = await select<{ n: string }>(
    `SELECT count(*) AS n FROM audit_logs a JOIN acquisition_prospects p ON p.id = a.entity_id AND p.organization_id = :org
      WHERE a.entity_type = 'acquisition_prospect' AND a.action = :action AND a.at > now() - interval '24 hours'`,
    { org, action: EMAIL_CHECK_ACTION },
    transaction
  );
  return Number(row?.n ?? 0);
}

/** False when the contact is gone or its address changed while it was being checked. */
export async function setEmailStatus(org: string, prospectId: string, contactId: string, email: string, status: EmailStatus): Promise<boolean> {
  const rows = await select<{ id: string }>(
    `UPDATE acquisition_contacts SET email_status = :status, updated_at = now()
      WHERE organization_id = :org AND prospect_id = :prospectId AND id = :contactId AND email = :email AND deleted_at IS NULL RETURNING id`,
    { org, prospectId, contactId, email, status }
  );
  return rows.length > 0;
}

/**
 * Removes contacts by ERASING them: the personal data is blanked in the same
 * statement, leaving an empty tombstone. Not recoverable, on purpose (DPDP).
 * With no contactId, erases every contact of the prospect.
 */
export async function eraseContacts(org: string, prospectId: string, contactId: string | null = null): Promise<number> {
  const rows = await select<{ id: string }>(
    `UPDATE acquisition_contacts SET name = '', designation = '', email = '', phone = '', email_status = 'unchecked',
            deleted_at = now(), updated_at = now()
      WHERE organization_id = :org AND prospect_id = :prospectId AND deleted_at IS NULL
        AND (CAST(:contactId AS uuid) IS NULL OR id = CAST(:contactId AS uuid)) RETURNING id`,
    { org, prospectId, contactId }
  );
  return rows.length;
}

// ---------- AI lock (one run per prospect at a time) ----------

export async function acquireAiLock(org: string, id: string, seconds: number): Promise<boolean> {
  const rows = await select<{ id: string }>(
    `UPDATE acquisition_prospects SET ai_lock_until = now() + make_interval(secs => :seconds)
      WHERE organization_id = :org AND id = :id AND deleted_at IS NULL AND (ai_lock_until IS NULL OR ai_lock_until < now())
      RETURNING id`,
    { org, id, seconds }
  );
  return rows.length > 0;
}

export async function releaseAiLock(org: string, id: string): Promise<void> {
  await exec('UPDATE acquisition_prospects SET ai_lock_until = NULL WHERE organization_id = :org AND id = :id', { org, id });
}

// ---------- Insights ----------

export type InsightKind = 'research' | 'score' | 'match';

export interface InsightRow {
  id: string;
  kind: InsightKind;
  ai_run_id: string | null;
  data_class: 'fixture' | 'real_lead';
  payload: Record<string, unknown>;
  review: Record<string, unknown> | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  created_by_name: string | null;
  created_at: string;
  run_provider: string | null;
  run_model: string | null;
  run_cost_usd: string | null;
  run_tokens: number | null;
  run_usage_unknown: boolean | null;
}

export async function currentInsights(org: string, prospectId: string): Promise<Partial<Record<InsightKind, InsightRow>>> {
  const rows = await select<InsightRow>(
    `SELECT i.id, i.kind, i.ai_run_id, i.data_class, i.payload, i.review, i.reviewed_at, i.created_at,
            rv.name AS reviewed_by_name, cb.name AS created_by_name,
            r.provider AS run_provider, r.model AS run_model, r.cost_usd AS run_cost_usd, r.total_tokens AS run_tokens,
            r.usage_unknown AS run_usage_unknown
       FROM acquisition_insights i
       LEFT JOIN users rv ON rv.id = i.reviewed_by_id
       LEFT JOIN users cb ON cb.id = i.created_by_id
       LEFT JOIN ai_runs r ON r.id = i.ai_run_id
      WHERE i.organization_id = :org AND i.prospect_id = :prospectId AND i.is_current`,
    { org, prospectId }
  );
  const out: Partial<Record<InsightKind, InsightRow>> = {};
  for (const r of rows) out[r.kind] = r;
  return out;
}

export async function saveInsight(
  org: string,
  prospectId: string,
  kind: InsightKind,
  aiRunId: string | null,
  dataClass: 'fixture' | 'real_lead',
  payload: Record<string, unknown>,
  userId: string,
  nextStatus: ProspectStatus | null
): Promise<string> {
  return sequelize.transaction(async (t) => {
    const prospect = await getProspect(org, prospectId, t, true);
    if (!prospect) throw new Error('prospect not found');
    await exec(
      `UPDATE acquisition_insights SET is_current = false WHERE organization_id = :org AND prospect_id = :prospectId AND kind = :kind AND is_current`,
      { org, prospectId, kind },
      t
    );
    const rows = await select<{ id: string }>(
      `INSERT INTO acquisition_insights (organization_id, prospect_id, kind, ai_run_id, data_class, payload, created_by_id)
       VALUES (:org, :prospectId, :kind, :aiRunId, :dataClass, CAST(:payload AS jsonb), :userId) RETURNING id`,
      { org, prospectId, kind, aiRunId, dataClass, payload: JSON.stringify(payload), userId },
      t
    );
    // A re-run of matching invalidates any review of the previous set.
    if (nextStatus && !['converted', 'pitch_approved'].includes(prospect.status)) {
      await setProspectStatus(org, prospectId, nextStatus, t);
    }
    return rows[0].id;
  });
}

export async function saveMatchReview(org: string, insightId: string, prospectId: string, review: Record<string, unknown>, userId: string, accepted: number): Promise<boolean> {
  return sequelize.transaction(async (t) => {
    const rows = await select<{ id: string }>(
      `UPDATE acquisition_insights SET review = CAST(:review AS jsonb), reviewed_by_id = :userId, reviewed_at = now()
        WHERE organization_id = :org AND id = :insightId AND prospect_id = :prospectId AND kind = 'match' AND is_current
        RETURNING id`,
      { org, insightId, prospectId, review: JSON.stringify(review), userId },
      t
    );
    if (!rows.length) return false;
    const p = await getProspect(org, prospectId, t, true);
    if (p && !['converted', 'pitch_approved'].includes(p.status) && accepted > 0) await setProspectStatus(org, prospectId, 'matched', t);
    return true;
  });
}

// ---------- Products (existing catalogue, this organisation, active only) ----------

export async function activeProducts(org: string): Promise<CatalogueProduct[]> {
  const rows = await select<{ id: string; name: string | null; category: string | null; description: string | null }>(
    `SELECT id, name, category, description FROM products
      WHERE organization_id = :org AND status = 'active' AND "deletedAt" IS NULL AND coalesce(btrim(name), '') <> ''
      ORDER BY name LIMIT 300`,
    { org }
  );
  return rows.map((r) => ({ id: r.id, name: r.name || '', category: r.category || '', description: (r.description || '').slice(0, 600) }));
}

// ---------- Pitches ----------

export interface PitchRow {
  id: string;
  version: number;
  subject: string;
  body: string;
  origin: 'ai' | 'manual';
  ai_run_id: string | null;
  status: PitchStatus;
  created_by_id: string;
  created_by_name: string | null;
  submitted_at: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_note: string;
  created_at: string;
  updated_at: string;
  run_cost_usd: string | null;
}

export async function listPitches(org: string, prospectId: string): Promise<PitchRow[]> {
  return select<PitchRow>(
    `SELECT pi.id, pi.version, pi.subject, pi.body, pi.origin, pi.ai_run_id, pi.status, pi.created_by_id, cb.name AS created_by_name,
            pi.submitted_at, db.name AS decided_by_name, pi.decided_at, pi.decision_note, pi.created_at, pi.updated_at,
            r.cost_usd AS run_cost_usd
       FROM acquisition_pitches pi
       LEFT JOIN users cb ON cb.id = pi.created_by_id
       LEFT JOIN users db ON db.id = pi.decided_by_id
       LEFT JOIN ai_runs r ON r.id = pi.ai_run_id
      WHERE pi.organization_id = :org AND pi.prospect_id = :prospectId
      ORDER BY pi.version DESC`,
    { org, prospectId }
  );
}

export async function getPitch(org: string, pitchId: string, transaction?: Transaction): Promise<(PitchRow & { prospect_id: string }) | null> {
  const rows = await select<PitchRow & { prospect_id: string }>(
    `SELECT pi.*, NULL::text AS created_by_name, NULL::text AS decided_by_name, NULL::text AS run_cost_usd
       FROM acquisition_pitches pi WHERE pi.organization_id = :org AND pi.id = :pitchId ${transaction ? 'FOR UPDATE' : ''}`,
    { org, pitchId },
    transaction
  );
  return rows[0] ?? null;
}

export async function createPitch(
  org: string,
  prospectId: string,
  input: { subject: string; body: string; origin: 'ai' | 'manual'; aiRunId: string | null; userId: string }
): Promise<string | null> {
  return sequelize.transaction(async (t) => {
    const p = await getProspect(org, prospectId, t, true); // serialises version numbering per prospect
    if (!p) return null;
    const [{ next }] = await select<{ next: number }>(
      'SELECT coalesce(max(version), 0) + 1 AS next FROM acquisition_pitches WHERE organization_id = :org AND prospect_id = :prospectId',
      { org, prospectId },
      t
    );
    const rows = await select<{ id: string }>(
      `INSERT INTO acquisition_pitches (organization_id, prospect_id, version, subject, body, origin, ai_run_id, created_by_id)
       VALUES (:org, :prospectId, :next, :subject, :body, :origin, :aiRunId, :userId) RETURNING id`,
      { org, prospectId, next, ...input },
      t
    );
    return rows[0].id;
  });
}

/** Edit a DRAFT in place (the database refuses edits to anything else). */
export async function editDraftPitch(org: string, pitchId: string, subject: string, body: string): Promise<boolean> {
  const rows = await select<{ id: string }>(
    `UPDATE acquisition_pitches SET subject = :subject, body = :body, updated_at = now()
      WHERE organization_id = :org AND id = :pitchId AND status = 'draft' RETURNING id`,
    { org, pitchId, subject, body }
  );
  return rows.length > 0;
}

/** Status transition with the expected current status in the WHERE clause — a concurrent change makes this a no-op. */
export async function transitionPitch(
  org: string,
  pitchId: string,
  from: PitchStatus,
  to: PitchStatus,
  decider: { userId: string; note: string } | null
): Promise<boolean> {
  return sequelize.transaction(async (t) => {
    const pitch = await getPitch(org, pitchId, t);
    if (!pitch || pitch.status !== from) return false;
    if (to === 'approved') {
      // Earlier approved versions of this prospect's pitch are superseded.
      await exec(
        `UPDATE acquisition_pitches SET status = 'superseded', updated_at = now()
          WHERE organization_id = :org AND prospect_id = :prospectId AND status = 'approved' AND id <> :pitchId`,
        { org, prospectId: pitch.prospect_id, pitchId },
        t
      );
    }
    await exec(
      `UPDATE acquisition_pitches SET status = :to, updated_at = now(),
              submitted_at = CASE WHEN :to = 'submitted' THEN now() WHEN :to = 'draft' THEN NULL ELSE submitted_at END,
              decided_by_id = CASE WHEN :to IN ('approved','rejected') THEN CAST(:deciderId AS uuid) ELSE decided_by_id END,
              decided_at = CASE WHEN :to IN ('approved','rejected') THEN now() ELSE decided_at END,
              decision_note = CASE WHEN :to IN ('approved','rejected') THEN :note ELSE decision_note END
        WHERE organization_id = :org AND id = :pitchId AND status = :from`,
      { org, pitchId, from, to, deciderId: decider?.userId ?? null, note: decider?.note ?? '' },
      t
    );
    if (to === 'approved') await setProspectStatus(org, pitch.prospect_id, 'pitch_approved', t);
    return true;
  });
}

export async function hasApprovedPitch(org: string, prospectId: string): Promise<boolean> {
  const rows = await select('SELECT 1 FROM acquisition_pitches WHERE organization_id = :org AND prospect_id = :prospectId AND status = \'approved\' LIMIT 1', { org, prospectId });
  return rows.length > 0;
}

// ---------- Conversion ----------

/** Marks the prospect converted exactly once. False when it already was (or is not this org's). */
export async function markConverted(org: string, prospectId: string, leadId: string, userId: string): Promise<boolean> {
  const rows = await select<{ id: string }>(
    `UPDATE acquisition_prospects SET status = 'converted', converted_lead_id = :leadId, converted_at = now(), converted_by_id = :userId, updated_at = now()
      WHERE organization_id = :org AND id = :prospectId AND deleted_at IS NULL AND converted_at IS NULL RETURNING id`,
    { org, prospectId, leadId, userId }
  );
  return rows.length > 0;
}

/** Written when an automatic AI step fails; the prospect is left alone for a while, so it cannot hold up the others. */
export const PIPELINE_FAILED_ACTION = 'Automatic pipeline could not run';
export const PIPELINE_RETRY_HOURS = 6;

/** AI calls this module made for the organisation in the last 24 hours. */
export async function aiRunsToday(org: string): Promise<number> {
  const [row] = await select<{ n: string }>(
    `SELECT count(*) AS n FROM ai_runs WHERE organization_id = :org AND purpose LIKE 'acq\\_%' AND created_at > now() - interval '24 hours'`,
    { org }
  );
  return Number(row?.n ?? 0);
}

// ---------- Replies ----------

/** Audit action holding a logged reply; new_status is the outcome and the latest row wins. */
export const REPLY_ACTION = 'Reply logged';

export async function latestReply(org: string, prospectId: string): Promise<LoggedReply | null> {
  const rows = await select<LoggedReply>(
    `SELECT a.new_status AS outcome, a.at, a.by
       FROM audit_logs a JOIN acquisition_prospects p ON p.id = a.entity_id AND p.organization_id = :org
      WHERE a.entity_type = 'acquisition_prospect' AND a.entity_id = :prospectId AND a.action = :action
      ORDER BY a.at DESC LIMIT 1`,
    { org, prospectId, action: REPLY_ACTION }
  );
  return rows[0] ?? null;
}

/**
 * Saves a reply: outcome, pasted text (on the CRM lead) and withdrawal of any
 * follow-up still waiting for approval — together or not at all. The outcome
 * row is written here and not with logAudit, which hides failures: a lost
 * "not interested" would let the follow-ups carry on. Returns how many
 * pitches were withdrawn, or null when the prospect is not a converted one.
 */
export async function recordReply(
  org: string,
  prospectId: string,
  reply: { outcome: ReplyOutcome; text: string; leadId: string | null },
  actor: { userId: string; username: string; role: string; ip: string }
): Promise<number | null> {
  return sequelize.transaction(async (t) => {
    const p = await getProspect(org, prospectId, t, true);
    if (!p || p.status !== 'converted') return null;
    await db.AuditLog.create({
      at: new Date(), by: actor.username, actor_id: actor.userId, role: actor.role,
      entity_type: 'acquisition_prospect', entity_id: prospectId, action: REPLY_ACTION,
      previous_status: '', new_status: reply.outcome, remarks: REPLY_LABEL[reply.outcome], ip: actor.ip
    } as never, { transaction: t });
    if (reply.text && reply.leadId) {
      await createInteraction({ leadId: reply.leadId, channel: 'email', direction: 'inbound', body: reply.text, createdBy: actor.userId }, t);
    }
    const withdrawn = await select<{ id: string }>(
      `UPDATE acquisition_pitches SET status = 'draft', submitted_at = NULL, updated_at = now()
        WHERE organization_id = :org AND prospect_id = :prospectId AND status = 'submitted' RETURNING id`,
      { org, prospectId },
      t
    );
    return withdrawn.length;
  });
}

// ---------- Reporting ----------

export interface AcquisitionSummary {
  total: number;
  byStatus: Record<string, number>;
  researched: number;
  scored: number;
  qualified: number;
  matched: number;
  pitchesPending: number;
  approved: number;
  converted: number;
  aiCostUsdMonth: number;
  aiRunsMonth: number;
}

export async function summary(org: string): Promise<AcquisitionSummary> {
  const [counts] = await select<Record<string, string>>(
    `SELECT count(*) AS total,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM acquisition_insights i WHERE i.prospect_id = p.id AND i.kind = 'research')) AS researched,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM acquisition_insights i WHERE i.prospect_id = p.id AND i.kind = 'score')) AS scored,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM acquisition_insights i WHERE i.prospect_id = p.id AND i.kind = 'score' AND i.is_current AND (i.payload->>'qualified')::boolean)) AS qualified,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM acquisition_insights i WHERE i.prospect_id = p.id AND i.kind = 'match' AND i.is_current AND i.review IS NOT NULL)) AS matched,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM acquisition_pitches pi WHERE pi.prospect_id = p.id AND pi.status = 'approved')) AS approved,
            count(*) FILTER (WHERE converted_at IS NOT NULL) AS converted
       FROM acquisition_prospects p WHERE p.organization_id = :org AND p.deleted_at IS NULL AND NOT p.is_sample`,
    { org }
  );
  const byStatusRows = await select<{ status: string; n: string }>(
    'SELECT status, count(*) AS n FROM acquisition_prospects WHERE organization_id = :org AND deleted_at IS NULL AND NOT is_sample GROUP BY status',
    { org }
  );
  const [pending] = await select<{ n: string }>(
    `SELECT count(*) AS n FROM acquisition_pitches pi JOIN acquisition_prospects p ON p.id = pi.prospect_id AND p.deleted_at IS NULL AND NOT p.is_sample
      WHERE pi.organization_id = :org AND pi.status = 'submitted'`,
    { org }
  );
  const [cost] = await select<{ cost: string | null; runs: string }>(
    `SELECT sum(cost_usd) AS cost, count(*) AS runs FROM ai_runs
      WHERE organization_id = :org AND purpose LIKE 'acq\\_%' AND created_at >= date_trunc('month', now())`,
    { org }
  );
  const n = (v: unknown) => Number(v ?? 0) || 0;
  return {
    total: n(counts?.total),
    byStatus: Object.fromEntries(byStatusRows.map((r) => [r.status, n(r.n)])),
    researched: n(counts?.researched),
    scored: n(counts?.scored),
    qualified: n(counts?.qualified),
    matched: n(counts?.matched),
    pitchesPending: n(pending?.n),
    approved: n(counts?.approved),
    converted: n(counts?.converted),
    aiCostUsdMonth: Math.round(n(cost?.cost) * 10000) / 10000,
    aiRunsMonth: n(cost?.runs)
  };
}

export interface ActivityRow {
  at: string;
  by: string;
  action: string;
  remarks: string;
  entity_id: string;
  company_name: string;
}

/** Audit history for this organisation's prospects (joined through the prospect, so another org's rows never match). */
export async function recentActivity(org: string, prospectId: string | null, limit = 25): Promise<ActivityRow[]> {
  return select<ActivityRow>(
    `SELECT a.at, a.by, a.action, a.remarks, a.entity_id, p.company_name
       FROM audit_logs a JOIN acquisition_prospects p ON p.id = a.entity_id AND p.organization_id = :org
      WHERE a.entity_type = 'acquisition_prospect' ${prospectId ? 'AND a.entity_id = :prospectId' : ''}
      ORDER BY a.at DESC LIMIT :limit`,
    { org, prospectId, limit }
  );
}

/** Pitches waiting for approval, with their prospect — the approval queue. */
export async function listSubmittedPitches(org: string): Promise<{
  id: string; prospect_id: string; company_name: string; subject: string; body: string; version: number;
  created_by_id: string; submitted_at: string | null; score_value: number | null; score_band: string | null; tier: string | null; city: string; industry: string;
}[]> {
  return select(
    `SELECT pi.id, pi.prospect_id, p.company_name, p.city, p.industry, pi.subject, pi.body, pi.version, pi.created_by_id, pi.submitted_at,
            (s.payload->>'value')::int AS score_value, s.payload->>'band' AS score_band, s.payload->>'tier' AS tier
       FROM acquisition_pitches pi
       JOIN acquisition_prospects p ON p.id = pi.prospect_id AND p.deleted_at IS NULL
       LEFT JOIN acquisition_insights s ON s.prospect_id = p.id AND s.kind = 'score' AND s.is_current
      WHERE pi.organization_id = :org AND pi.status = 'submitted'
      ORDER BY score_value DESC NULLS LAST, pi.submitted_at ASC
      LIMIT 100`,
    { org }
  );
}

/** Recent reviewer reasons for rejected pitches — fed back to the AI so it stops repeating them. */
export async function recentRejectionNotes(org: string, limit = 8): Promise<string[]> {
  const rows = await select<{ decision_note: string }>(
    `SELECT decision_note FROM acquisition_pitches
      WHERE organization_id = :org AND status = 'rejected' AND btrim(coalesce(decision_note, '')) <> ''
      ORDER BY decided_at DESC LIMIT ${Math.max(1, Math.min(20, limit))}`,
    { org }
  );
  return rows.map((r) => r.decision_note.trim().slice(0, 300));
}

/**
 * Converted prospects due a follow-up: the last decision on a pitch is 5+ days
 * old, the CRM lead has had no call since the approved one, fewer than 3 went
 * out, reviewers did not already reject two follow-ups, the last automatic
 * attempt did not just fail, and nothing is waiting for approval. Drafts left
 * over from before the conversion do not count as waiting. A logged reply stops them
 * for good, except "not now", which pauses them. A draft from before the reply
 * was withdrawn by it (recordReply) and does not count as waiting.
 */
export async function prospectsDueFollowUp(org: string, limit = 5, onlyId: string | null = null): Promise<{ id: string; created_by_id: string; sent: number }[]> {
  return select(
    `SELECT p.id, p.created_by_id, count(*) FILTER (WHERE pi.status IN ('approved','superseded'))::int AS sent
       FROM acquisition_prospects p
       JOIN acquisition_pitches pi ON pi.prospect_id = p.id
       LEFT JOIN leads l ON l.id = p.converted_lead_id
       LEFT JOIN LATERAL (
         SELECT a.new_status, a.at FROM audit_logs a
          WHERE a.entity_type = 'acquisition_prospect' AND a.entity_id = p.id AND a.action = :replyAction
          ORDER BY a.at DESC LIMIT 1) r ON true
      WHERE p.organization_id = :org AND p.deleted_at IS NULL AND p.status = 'converted' AND p.created_by_id IS NOT NULL
        AND (r.at IS NULL OR (r.new_status = 'not_now' AND r.at < now() - make_interval(days => :pauseDays)))
        AND (CAST(:onlyId AS uuid) IS NULL OR p.id = CAST(:onlyId AS uuid))
        AND NOT EXISTS (SELECT 1 FROM audit_logs f WHERE f.entity_type = 'acquisition_prospect' AND f.entity_id = p.id
                          AND f.action = :failedAction AND f.at > now() - make_interval(hours => :retryHours))
      GROUP BY p.id, p.created_by_id, r.at
     HAVING count(*) FILTER (WHERE pi.status IN ('approved','superseded')) BETWEEN 1 AND 2
        AND count(*) FILTER (WHERE pi.status = 'submitted' OR (pi.status = 'draft' AND pi.created_at > greatest(p.converted_at, r.at))) = 0
        AND count(*) FILTER (WHERE pi.status = 'rejected' AND pi.created_at > p.converted_at) < 2
        AND max(pi.decided_at) FILTER (WHERE pi.status IN ('approved','rejected')) < now() - interval '5 days'
        AND (max(l.called_at) IS NULL OR max(l.called_at) < max(pi.decided_at) FILTER (WHERE pi.status = 'approved'))
      ORDER BY max(pi.decided_at)
      LIMIT ${Math.max(1, Math.min(50, limit))}`,
    { org, onlyId, replyAction: REPLY_ACTION, pauseDays: NOT_NOW_PAUSE_DAYS, failedAction: PIPELINE_FAILED_ACTION, retryHours: PIPELINE_RETRY_HOURS }
  );
}
