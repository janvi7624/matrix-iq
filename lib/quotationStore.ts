import { Model, Op, QueryTypes, Transaction } from 'sequelize';
import { normalizeTermsChoice } from './quotationTerms';
import { QuotationEffectiveStatus, QuotationRecord, QuotationStatus } from './types';
import { computeQuotationPrefix, formatQuotationNumber } from './quotationNumber';
import { getAppConfig } from './appConfigStore';
import { seriesPrefix } from './numberSeries';
import { DomainKey } from './types';
import { db, isUuid, sequelize } from './db';
import { sqlOrgId } from './tenant/scoping';
import type { ProposalDetails } from './quotationProposal';
import { resolveVisibilityScope } from './departmentScope';
import { findUserByUsername } from './userStore';
import { sendQuotationStatusEmail } from './email/notifications';

const UNKNOWN_USER_ID = '00000000-0000-0000-0000-000000000000';

function isoOrEmpty(value: unknown): string {
  if (!value) return '';
  return value instanceof Date ? value.toISOString() : String(value);
}

const QUOTATION_INCLUDE = [
  { get model() { return db.User; }, as: 'creator', attributes: ['id', 'username'] },
  {
    get model() { return db.QuotationFollowUp; },
    as: 'followUps',
    include: [{ get model() { return db.User; }, as: 'creator', attributes: ['username'] }],
    separate: true,
    order: [['created_at', 'ASC']]
  }
];

function toRecord(row: Model): QuotationRecord {
  const plain = row.get({ plain: true }) as Record<string, unknown>;
  const followUps = ((plain.followUps as Record<string, unknown>[]) ?? []).map((fu) => ({
    at: isoOrEmpty(fu.created_at),
    by: (fu.creator as { username?: string } | null)?.username ?? '',
    note: (fu.note as string) ?? ''
  }));

  return {
    id: plain.id as string,
    quotation_number: (plain.quotation_number as string) ?? '',
    created_at: isoOrEmpty(plain.createdAt),
    project_id: (plain.project_id as string) ?? '',
    // Populated only by the list read path below (attachSalesPersons) —
    // every other caller of toRecord gets it empty, same as any other
    // resolved display field.
    sales_person: '',
    created_by: (plain.creator as { username?: string } | null)?.username ?? '',
    status: plain.status as QuotationStatus,
    status_changed_at: isoOrEmpty(plain.status_changed_at),
    prepared_by: (plain.prepared_by as string) ?? '',
    prepared_by_phone: (plain.prepared_by_phone as string) ?? '',
    prepared_by_email: (plain.prepared_by_email as string) ?? '',
    prepared_by_user_id: (plain.prepared_by_user_id as string) ?? '',
    client_name: (plain.client_name as string) ?? '',
    client_company: (plain.client_company as string) ?? '',
    client_email: (plain.client_email as string) ?? '',
    client_phone: (plain.client_phone as string) ?? '',
    client_address: (plain.client_address as string) ?? '',
    project_vertical: (plain.project_vertical as string) ?? '',
    domain_summary: (plain.domain_summary as string) ?? '',
    products_summary: (plain.products_summary as string) ?? '',
    products_json: JSON.stringify(plain.products_json ?? []),
    subtotal: Number(plain.subtotal ?? 0),
    markup_percent: Number(plain.markup_percent ?? 0),
    discount_total: Number(plain.discount_total ?? 0),
    gst_amount: Number(plain.gst_amount ?? 0),
    total: Number(plain.total ?? 0),
    validity_days: Number(plain.validity_days ?? 0),
    freight_included: Boolean(plain.freight_included),
    installation_included: Boolean(plain.installation_included),
    delivery_period: (plain.delivery_period as string) ?? '',
    warranty_terms: (plain.warranty_terms as string) ?? '',
    terms: normalizeTermsChoice(plain.terms_json),
    proposal_kind: ((plain.proposal_kind as string) ?? '') as QuotationRecord['proposal_kind'],
    // Returned as a parsed object, unlike products_json which this store hands
    // back as a string — a proposal is read field by field by the form, not
    // re-parsed by every caller.
    proposal: (plain.proposal_json as QuotationRecord['proposal']) ?? null,
    last_follow_up_at: isoOrEmpty(plain.last_follow_up_at),
    follow_up_notes_json: JSON.stringify(followUps),
    original_quotation_id: (plain.original_quotation_id as string) ?? '',
    revision_number: Number(plain.revision_number ?? 0),
    revision_reason: (plain.revision_reason as string) ?? ''
  };
}

export interface CreateQuotationInput {
  prefix?: string;
  projectId?: string;
  createdBy?: string;
  domains?: DomainKey[];
  preparedBy?: string;
  preparedByPhone?: string;
  preparedByEmail?: string;
  preparedByUserId?: string;
  clientName?: string;
  clientCompany?: string;
  clientEmail?: string;
  clientPhone?: string;
  clientAddress?: string;
  projectVertical?: string;
  domainSummary?: string;
  productsSummary?: string;
  products?: unknown;
  subtotal?: number;
  markupPercent?: number;
  discountTotal?: number;
  gstAmount?: number;
  total?: number;
  validityDays?: number;
  freightIncluded?: boolean;
  installationIncluded?: boolean;
  deliveryPeriod?: string;
  warrantyTerms?: string;
  terms?: unknown;
  /** Project / Tender Proposal — see lib/quotationProposal.ts. */
  proposalKind?: 'project' | 'tender' | 'modular' | null;
  proposal?: ProposalDetails | null;
}

// Atomically claims the next sequence number for one calendar day, shared
// across every domain prefix that day (NT-AI-.../001, NT-ROBO-.../002,
// NT-AV-.../003, ... rather than each prefix independently resetting to
// 001) — the INSERT ... ON CONFLICT ... DO UPDATE is a single statement, so
// Postgres's own row-level locking makes this safe under concurrent callers
// without an explicit transaction/advisory lock. Replaces the old "scan
// every quotation_number, take max+1" approach, which was both wrong (reset
// per prefix, not just per day) and race-prone (read-then-write with no
// locking at all).
//
// Per organization: each org has its own daily counter, keyed
// (organization_id, sequence_date) — see
// db/migrations/20261205110000-quotation-sequences-per-org.js.
async function nextSequenceForDay(dateOnly: string, transaction?: Transaction): Promise<number> {
  const orgId = await sqlOrgId('quotation sequence');
  const rows = await sequelize.query<{ last_value: number }>(
    `INSERT INTO quotation_sequences (organization_id, sequence_date, last_value, updated_at)
     VALUES (:orgId, :d, 1, NOW())
     ON CONFLICT (organization_id, sequence_date)
     DO UPDATE SET last_value = quotation_sequences.last_value + 1, updated_at = NOW()
     RETURNING last_value`,
    { replacements: { orgId, d: dateOnly }, type: QueryTypes.SELECT, transaction }
  );
  return rows[0].last_value;
}

async function nextQuotationNumber(prefix: string, now: Date, transaction?: Transaction): Promise<string> {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const dateOnly = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  // Read before the sequence is claimed: a failed read burns no number, and
  // claiming it locks that day's counter row.
  const companyPrefix = seriesPrefix(await getAppConfig(), 'quotation');
  const sequence = await nextSequenceForDay(dateOnly, transaction);
  return formatQuotationNumber(companyPrefix, prefix, year, month, day, sequence);
}

// options.transaction: run the number draw and the insert inside the caller's
// transaction, so a caller that rolls back (e.g. lost a race) burns no number.
export async function createQuotation(input: CreateQuotationInput, options: { transaction?: Transaction } = {}): Promise<QuotationRecord> {
  const { transaction } = options;
  const now = new Date();
  const prefix = input.prefix || computeQuotationPrefix(input.domains || []);
  const quotationNumber = await nextQuotationNumber(prefix, now, transaction);
  const creator = input.createdBy ? await db.User.findOne({ where: { username: input.createdBy } as never, transaction }) : null;

  const row = await db.Quotation.create({
    quotation_number: quotationNumber,
    project_id: input.projectId || null,
    created_by: creator ? creator.get('id') : null,
    status: 'sent',
    prepared_by: input.preparedBy || '',
    prepared_by_phone: input.preparedByPhone || '',
    prepared_by_email: input.preparedByEmail || '',
    prepared_by_user_id: input.preparedByUserId || null,
    client_name: input.clientName || '',
    client_company: input.clientCompany || '',
    client_email: input.clientEmail || '',
    client_phone: input.clientPhone || '',
    client_address: input.clientAddress || '',
    project_vertical: input.projectVertical || '',
    domain_summary: input.domainSummary || '',
    products_summary: input.productsSummary || '',
    products_json: input.products || [],
    subtotal: Number(input.subtotal) || 0,
    markup_percent: Number(input.markupPercent) || 0,
    discount_total: Number(input.discountTotal) || 0,
    gst_amount: Number(input.gstAmount) || 0,
    total: Number(input.total) || 0,
    validity_days: Number(input.validityDays) || 7,
    freight_included: input.freightIncluded === true,
    installation_included: input.installationIncluded === true,
    delivery_period: input.deliveryPeriod || '',
    warranty_terms: input.warrantyTerms || '',
    terms_json: input.terms !== undefined ? normalizeTermsChoice(input.terms) : null,
    proposal_kind: input.proposalKind || null,
    proposal_json: input.proposal ?? null,
    last_follow_up_at: null,
    original_quotation_id: null,
    revision_number: 0,
    revision_reason: ''
  } as never, { transaction });

  return (await findQuotationById(row.get('id') as string, transaction)) as QuotationRecord;
}

// Creates a new, independent QuotationRecord linked back to the ORIGINAL
// (root) quotation — the original itself is never mutated. Numbered
// QT-00123 -> QT-00123.01 -> QT-00123.02 off the root's own quotation_number,
// regardless of which existing version the revision was made from.
export async function createQuotationRevision(sourceId: string, input: CreateQuotationInput, reason: string): Promise<QuotationRecord | null> {
  if (!isUuid(sourceId)) return null;
  const source = await db.Quotation.findByPk(sourceId);
  if (!source) return null;
  const sourcePlain = source.get({ plain: true }) as Record<string, unknown>;
  const rootId = (sourcePlain.original_quotation_id as string) || (sourcePlain.id as string);
  const root = await db.Quotation.findByPk(rootId);
  if (!root) return null;
  const rootPlain = root.get({ plain: true }) as Record<string, unknown>;

  const revisionCount = await db.Quotation.count({ where: { original_quotation_id: rootId } as never });
  const nextRevisionNumber = revisionCount + 1;
  const quotationNumber = `${rootPlain.quotation_number}.${String(nextRevisionNumber).padStart(2, '0')}`;
  const creator = input.createdBy ? await db.User.findOne({ where: { username: input.createdBy } as never }) : null;

  const row = await db.Quotation.create({
    quotation_number: quotationNumber,
    project_id: input.projectId ?? rootPlain.project_id,
    created_by: creator ? creator.get('id') : null,
    status: 'sent',
    prepared_by: input.preparedBy ?? rootPlain.prepared_by,
    prepared_by_phone: input.preparedByPhone ?? rootPlain.prepared_by_phone,
    prepared_by_email: input.preparedByEmail ?? rootPlain.prepared_by_email,
    prepared_by_user_id: input.preparedByUserId ?? rootPlain.prepared_by_user_id,
    client_name: input.clientName ?? rootPlain.client_name,
    client_company: input.clientCompany ?? rootPlain.client_company,
    client_email: input.clientEmail ?? rootPlain.client_email,
    client_phone: input.clientPhone ?? rootPlain.client_phone,
    client_address: input.clientAddress ?? rootPlain.client_address,
    project_vertical: input.projectVertical ?? rootPlain.project_vertical,
    domain_summary: input.domainSummary ?? rootPlain.domain_summary,
    products_summary: input.productsSummary ?? rootPlain.products_summary,
    products_json: input.products !== undefined ? input.products : rootPlain.products_json,
    subtotal: input.subtotal !== undefined ? Number(input.subtotal) || 0 : rootPlain.subtotal,
    markup_percent: input.markupPercent !== undefined ? Number(input.markupPercent) || 0 : rootPlain.markup_percent,
    discount_total: input.discountTotal !== undefined ? Number(input.discountTotal) || 0 : rootPlain.discount_total,
    gst_amount: input.gstAmount !== undefined ? Number(input.gstAmount) || 0 : rootPlain.gst_amount,
    total: input.total !== undefined ? Number(input.total) || 0 : rootPlain.total,
    validity_days: input.validityDays !== undefined ? Number(input.validityDays) || 7 : rootPlain.validity_days,
    freight_included: input.freightIncluded !== undefined ? input.freightIncluded === true : rootPlain.freight_included,
    installation_included: input.installationIncluded !== undefined ? input.installationIncluded === true : rootPlain.installation_included,
    delivery_period: input.deliveryPeriod !== undefined ? input.deliveryPeriod || '' : rootPlain.delivery_period,
    warranty_terms: input.warrantyTerms !== undefined ? input.warrantyTerms || '' : rootPlain.warranty_terms,
    terms_json: input.terms !== undefined ? normalizeTermsChoice(input.terms) : (rootPlain.terms_json ?? null),
    last_follow_up_at: null,
    original_quotation_id: rootId,
    revision_number: nextRevisionNumber,
    revision_reason: reason
  } as never);

  return (await findQuotationById(row.get('id') as string)) ?? null;
}

// Every version of one quotation — the root plus every revision — oldest
// first, so a version-history table reads top-to-bottom in creation order.
export async function listQuotationVersions(anyVersionId: string): Promise<QuotationRecord[]> {
  if (!isUuid(anyVersionId)) return [];
  const anyVersion = await db.Quotation.findByPk(anyVersionId);
  if (!anyVersion) return [];
  const anyPlain = anyVersion.get({ plain: true }) as Record<string, unknown>;
  const rootId = (anyPlain.original_quotation_id as string) || (anyPlain.id as string);

  const rows = await db.Quotation.findAll({
    where: { [Op.or]: [{ id: rootId }, { original_quotation_id: rootId }] } as never,
    include: QUOTATION_INCLUDE as never,
    order: [['revision_number', 'ASC']]
  });
  return rows.map(toRecord);
}

export async function logQuotationFollowUp(id: string, by: string, note: string): Promise<QuotationRecord | null> {
  if (!isUuid(id)) return null;
  const row = await db.Quotation.findByPk(id);
  if (!row) return null;
  const creator = await db.User.findOne({ where: { username: by } as never });
  const now = new Date();
  await db.QuotationFollowUp.create({ quotation_id: id, note, created_by: creator ? creator.get('id') : null } as never);
  await row.update({ last_follow_up_at: now } as never);
  return (await findQuotationById(id)) ?? null;
}

// Direct write of the owner field — Quotation has no generic update(id,
// patch) at all today (only updateQuotationStatus), so this is additive, not
// a change to any existing whitelist. Used by the Employee Exit bulk-
// reassignment flow, which passes its own transaction.
export async function reassignQuotationOwner(id: string, newOwnerId: string, options?: { transaction?: Transaction }): Promise<void> {
  if (!isUuid(id) || !isUuid(newOwnerId)) return;
  await db.Quotation.update({ created_by: newOwnerId } as never, { where: { id } as never, transaction: options?.transaction });
}

export async function findQuotationById(id: string, transaction?: Transaction): Promise<QuotationRecord | undefined> {
  if (!isUuid(id)) return undefined;
  const row = await db.Quotation.findByPk(id, { include: QUOTATION_INCLUDE as never, transaction });
  return row ? toRecord(row) : undefined;
}

export async function deleteQuotation(id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const row = await db.Quotation.findByPk(id);
  if (!row) return false;
  await row.destroy();
  return true;
}

export async function updateQuotationStatus(id: string, status: QuotationStatus, actorUsername?: string): Promise<QuotationRecord | null> {
  if (!isUuid(id)) return null;
  const row = await db.Quotation.findByPk(id);
  if (!row) return null;
  const previousStatus = row.get('status') as QuotationStatus;
  // A revision REPLACES the quotation it was made from (QT-001 -> QT-001.01),
  // so only one version of a quotation can be the deal that was won. Without
  // this, marking the revision Won and later the original (both are listed,
  // e.g. in the Targets weekly update) counted the same deal twice.
  if (status === 'approved' && previousStatus !== 'approved') {
    const rootId = (row.get('original_quotation_id') as string | null) || id;
    const { Op } = db.Sequelize as unknown as { Op: Record<string, symbol> };
    const wonSibling = await db.Quotation.findOne({
      where: { id: { [Op.ne]: id }, status: 'approved', [Op.or]: [{ id: rootId }, { original_quotation_id: rootId }] } as never,
      attributes: ['quotation_number']
    });
    if (wonSibling) {
      const err = new Error(`${wonSibling.get('quotation_number')} — another version of this quotation — is already marked Won. Only one version can be won; change that one first.`);
      err.name = 'ConflictError';
      throw err;
    }
  }
  // status_changed_at (see QuotationRecord's comment) — stamps "now" the
  // moment it becomes Approved/Rejected, clears on a reopen back to
  // draft/sent so a reopened quotation doesn't stay eligible for the
  // Quotation list's 90-day auto-hide.
  const attrs: Record<string, unknown> = { status };
  if (status !== previousStatus) {
    attrs.status_changed_at = status === 'approved' || status === 'rejected' ? new Date() : null;
  }
  // Conditional on the status we read, not just id — two concurrent status
  // changes (e.g. one approving, one rejecting the same quotation) would
  // otherwise both pass and both fire a "status changed" email, one of them
  // describing a status that's no longer the stored one.
  const [affected] = await db.Quotation.update(attrs as never, {
    where: { id, status: previousStatus } as never
  });
  if (affected === 0) return null;
  const updated = await findQuotationById(id);
  if (!updated) return null;

  // 'draft' isn't a notify-worthy transition (an edit back to draft, not a
  // client-facing event) — only sent/approved/rejected are. A quotation's
  // own creator can change its status themselves (e.g. draft -> sent), so
  // skip the email when the actor and the creator are the same person.
  if (status !== previousStatus && (status === 'sent' || status === 'approved' || status === 'rejected') && updated.created_by && updated.created_by !== actorUsername) {
    const creator = await findUserByUsername(updated.created_by);
    if (creator?.email) {
      void sendQuotationStatusEmail({
        name: creator.name,
        email: creator.email,
        quotationNumber: updated.quotation_number,
        clientName: updated.client_name || updated.client_company,
        status,
        total: updated.total
      });
    }
  }

  return updated;
}

// 'sent' quotations past their validity window read as 'expired' everywhere
// (stats, filters, badges) without a stored value or background job — the
// persisted `status` only changes on an explicit user action.
export function computeEffectiveStatus(record: QuotationRecord): QuotationEffectiveStatus {
  if (record.status === 'sent') {
    const createdAt = new Date(record.created_at).getTime();
    if (!Number.isNaN(createdAt)) {
      const expiresAt = createdAt + (record.validity_days || 0) * 24 * 60 * 60 * 1000;
      if (Date.now() > expiresAt) return 'expired';
    }
  }
  return record.status;
}

export interface QuotationFilters {
  query?: string;
  // Narrows to exactly this one user's quotations — for an admin-facing
  // per-user lookup (Activity, Performance Review, the salesPerson filter
  // on the admin Quotations console), not for "what can the CURRENT viewer
  // see". Combines with viewerUsername below when both are given: the
  // result is still clamped to the viewer's own scope, so this can't be
  // used to reach into another department's quotations by owner id.
  // A list narrows to ANY of those users, each matched exactly as a single
  // value is, and clamped to the viewer's scope the same way.
  ownerUsername?: string | string[];
  // The CURRENT viewer — when set, department-scopes the result to what
  // they're allowed to see (org-wide, or own + managed department's team).
  // See lib/departmentScope.ts.
  viewerUsername?: string;
  /** One status or several (any of them matches). */
  status?: QuotationEffectiveStatus | QuotationEffectiveStatus[];
  projectId?: string;
  dateFrom?: string;
  dateTo?: string;
}

/** Exactly the columns app/api/dashboard/route.ts's own consumers read — see listQuotationsForDashboard below. */
const DASHBOARD_ATTRIBUTES = ['id', 'created_by', 'status', 'project_id', 'total', 'prepared_by', 'prepared_by_user_id', 'created_at', 'last_follow_up_at', 'validity_days'];

/**
 * REL-PERF-001: the Dashboard's own quotation read — the viewer-scoped case
 * of searchQuotationsFiltered above with no other filter, but scoped to
 * exactly the columns its own consumers read: headlineKpis' count/sum,
 * needsFollowUp (created_at/last_follow_up_at), computeEffectiveStatus
 * (status/created_at/validity_days) for a manager-tier viewer's
 * quotationStats, and (for a Sales-leadership viewer) buildSalesTeamSummary's
 * `Pick<QuotationRecord, 'created_by'|'status'|'project_id'|'total'|
 * 'prepared_by'|'prepared_by_user_id'>`.
 *
 * Drops the `followUps` association entirely — `last_follow_up_at` is a raw
 * column on the row itself, not derived from it, so nothing here needed
 * that extra query — and skips attachSalesPersons/attachPartnerShareState,
 * which only resolve `sales_person`/partner-share display fields that no
 * Dashboard consumer reads. Measured at 726ms of the Dashboard's ~3s load
 * before this change.
 */
export async function listQuotationsForDashboard(viewerUsername: string): Promise<QuotationRecord[]> {
  const scope = await resolveVisibilityScope(viewerUsername);
  const where: Record<string | symbol, unknown> = scope.seesOrgWide
    ? {}
    : {
        [Op.or]: [
          { created_by: { [Op.in]: scope.scopedUserIds ?? [] } },
          { prepared_by_user_id: { [Op.in]: scope.scopedUserIds ?? [] } }
        ]
      };
  const rows = await db.Quotation.findAll({
    where: where as never,
    include: [{ model: db.User, as: 'creator', attributes: ['id', 'username'] }],
    attributes: DASHBOARD_ATTRIBUTES,
    order: [['created_at', 'DESC']]
  });
  const records = rows.map(toRecord);
  return markClosedProjects(records);
}

export async function searchQuotationsFiltered(filters: QuotationFilters): Promise<QuotationRecord[]> {
  const andConditions: Record<string | symbol, unknown>[] = [];

  // One owner (every legacy caller) or several (a multi-select filter: any of
  // them). Each name gets exactly the clause a single owner always got.
  const ownerNames = Array.from(new Set(
    (Array.isArray(filters.ownerUsername) ? filters.ownerUsername : [filters.ownerUsername]).filter((name): name is string => !!name)
  ));
  if (ownerNames.length) {
    const ownerClauses = await Promise.all(ownerNames.map(async (ownerName): Promise<Record<string | symbol, unknown>> => {
      const user = await db.User.findOne({
        where: {
          [Op.or]: [
            { username: ownerName },
            { name: ownerName }
          ]
        } as never
      });
      if (user) {
        return {
          [Op.or]: [
            { created_by: user.get('id') },
            // prepared_by_user_id is the exact, reliable match (set for every
            // quotation created since this field existed); the two prepared_by
            // string comparisons stay as a fallback for older quotations that
            // predate it, or a self-service quotation where prepared_by was
            // typed/derived as the user's own name/username.
            { prepared_by_user_id: user.get('id') },
            { prepared_by: ownerName },
            { prepared_by: user.get('name') }
          ]
        };
      }
      return {
        [Op.or]: [
          { prepared_by: ownerName },
          { created_by: '00000000-0000-0000-0000-000000000000' }
        ]
      };
    }));
    andConditions.push(ownerClauses.length === 1 ? ownerClauses[0] : { [Op.or]: ownerClauses });
  }

  // Clamps to the viewer's own department scope — org-wide for
  // Admin/Super Admin (or any role with viewAllDepartments), otherwise the
  // viewer's own quotations plus their managed department's team, otherwise
  // own-only. AND'd with ownerUsername above (never OR'd), so the
  // salesPerson filter can only narrow within this scope, not widen past it.
  //
  // Matches on prepared_by_user_id too, not just created_by — otherwise a
  // quotation Khushi/Maulik created "on behalf of" someone outside their own
  // scope (e.g. a non-privileged viewer looking at just their own id) would
  // get silently AND'd back out here even though the ownerUsername clause
  // above already matched it via prepared_by_user_id, since created_by is
  // Khushi/Maulik's id, not the viewer's.
  if (filters.viewerUsername) {
    const scope = await resolveVisibilityScope(filters.viewerUsername);
    if (!scope.seesOrgWide) {
      const scopedIds = scope.scopedUserIds ?? [];
      andConditions.push({
        [Op.or]: [
          { created_by: { [Op.in]: scopedIds } },
          { prepared_by_user_id: { [Op.in]: scopedIds } }
        ]
      });
    }
  }

  if (filters.projectId) andConditions.push({ project_id: filters.projectId });

  const where: Record<string | symbol, unknown> = andConditions.length ? { [Op.and]: andConditions } : {};

  const rows = await db.Quotation.findAll({ where: where as never, include: QUOTATION_INCLUDE as never, order: [['created_at', 'DESC']] });
  let records = rows.map(toRecord);

  // Rejected is the UMBRELLA for a dead quotation: a validity window that ran
  // out with no answer is a rejection by default, so filtering to Rejected
  // returns the expired ones too. Without this the Quotations list hides 29
  // expired quotes as closed and then shows none of them under the only
  // status a person would think to pick.
  //
  // Picking Expired specifically still narrows to just those, which is the
  // more useful question of the two — "which died from silence" rather than
  // "which were turned down".
  const statuses = (Array.isArray(filters.status) ? filters.status : [filters.status]).filter((s): s is QuotationEffectiveStatus => !!s);
  if (statuses.length) {
    records = records.filter((r) => {
      const effective = computeEffectiveStatus(r);
      return statuses.some((status) => (status === 'rejected' ? effective === 'rejected' || effective === 'expired' : effective === status));
    });
  }
  if (filters.dateFrom) records = records.filter((r) => r.created_at.slice(0, 10) >= filters.dateFrom!);
  if (filters.dateTo) records = records.filter((r) => r.created_at.slice(0, 10) <= filters.dateTo!);
  if (filters.query && filters.query.trim()) {
    const q = filters.query.trim().toLowerCase();
    records = records.filter((r) =>
      [r.quotation_number, r.prepared_by, r.created_by, r.client_name, r.client_company, r.project_vertical]
        .filter(Boolean)
        .some((field) => field.toLowerCase().includes(q))
    );
  }
  // Resolved last, after every filter, so the project/owner lookup only runs
  // for the rows actually being returned.
  return attachPartnerShareState(await attachSalesPersons(records));
}

// Flags quotations whose project is already Won / Lost (project_closed), so
// follow-up counts skip decided deals. One query for the whole list.
async function markClosedProjects(records: QuotationRecord[]): Promise<QuotationRecord[]> {
  const projectIds = [...new Set(records.map((r) => r.project_id).filter((id) => id && isUuid(id)))];
  if (!projectIds.length) return records;
  const closed = await db.Project.findAll({
    where: { id: { [Op.in]: projectIds }, status: { [Op.in]: ['won', 'lost'] } } as never,
    attributes: ['id']
  });
  const ids = new Set(closed.map((r) => r.get('id') as string));
  return ids.size ? records.map((r) => (ids.has(r.project_id) ? { ...r, project_closed: true } : r)) : records;
}

// Fills in sales_person for a page of quotations: one query for the linked
// projects, one for the owners, regardless of how many rows. Done here
// rather than in each route so no list surface can forget it and quietly
// fall back to showing the creator again.
//
// A quotation with no project keeps sales_person '' — the table falls back
// to created_by there, which is the best available answer for a quotation
// that belongs to no pipeline.
async function attachSalesPersons(records: QuotationRecord[]): Promise<QuotationRecord[]> {
  const projectIds = [...new Set(records.map((r) => r.project_id).filter((id) => id && isUuid(id)))];
  if (!projectIds.length) return records;

  const projectRows = await db.Project.findAll({
    where: { id: { [Op.in]: projectIds } } as never,
    attributes: ['id', 'created_by', 'status']
  });
  const ownerIdByProject = new Map<string, string>();
  const closedProjects = new Set<string>();
  for (const row of projectRows) {
    const st = row.get('status') as string;
    if (st === 'won' || st === 'lost') closedProjects.add(row.get('id') as string);
    const ownerId = row.get('created_by') as string | null;
    if (ownerId) ownerIdByProject.set(row.get('id') as string, ownerId);
  }
  if (!ownerIdByProject.size) return records.map((r) => (closedProjects.has(r.project_id) ? { ...r, project_closed: true } : r));

  const owners = await db.User.findAll({
    where: { id: { [Op.in]: [...new Set(ownerIdByProject.values())] } } as never,
    attributes: ['id', 'username', 'name']
  });
  const labelByUserId = new Map<string, string>();
  for (const owner of owners) {
    labelByUserId.set(owner.get('id') as string, (owner.get('name') as string) || (owner.get('username') as string) || '');
  }

  return records.map((r) => {
    const ownerId = ownerIdByProject.get(r.project_id);
    const label = ownerId ? labelByUserId.get(ownerId) || '' : '';
    const closed = closedProjects.has(r.project_id);
    return label || closed ? { ...r, ...(label ? { sales_person: label } : {}), ...(closed ? { project_closed: true } : {}) } : r;
  });
}

/**
 * Tag each quotation with the partner it MAY be shared with, and whether it
 * already is.
 *
 * Batched over the whole result set — two queries regardless of how many
 * quotations are listed. The alternative, a per-row eligibility fetch from
 * the Share button, is one request per row: a list of thirty quotations
 * would fire thirty requests just to decide whether to draw a button.
 *
 * Both fields are '' / false on an ordinary direct quotation, which is what
 * tells the UI to render no share control at all.
 */
async function attachPartnerShareState(records: QuotationRecord[]): Promise<QuotationRecord[]> {
  const projectIds = [...new Set(records.map((r) => r.project_id).filter((id) => id && isUuid(id)))];
  if (!projectIds.length) return records;

  const projectRows = await db.Project.findAll({
    where: { id: { [Op.in]: projectIds } } as never,
    attributes: ['id', 'partner_id'],
    include: [{ model: db.Partner, as: 'partner', attributes: ['id', 'company_name', 'partner_code'], required: true }]
  });
  if (!projectRows.length) return records;

  const partnerByProject = new Map<string, { id: string; label: string }>();
  for (const row of projectRows) {
    const plain = row.get({ plain: true }) as Record<string, unknown>;
    const partner = plain.partner as { id?: string; company_name?: string; partner_code?: string } | null;
    if (partner?.id) {
      partnerByProject.set(plain.id as string, { id: partner.id, label: `${partner.company_name} (${partner.partner_code})` });
    }
  }
  if (!partnerByProject.size) return records;

  // Only live shares count — a revoked one must read as "not shared" so the
  // button offers to share again rather than to withdraw.
  const shareRows = await db.PartnerQuotationShare.findAll({
    where: { quotation_id: { [Op.in]: records.map((r) => r.id) }, revoked_at: null } as never,
    attributes: ['quotation_id']
  });
  const sharedIds = new Set(shareRows.map((r) => r.get('quotation_id') as string));

  return records.map((r) => {
    const partner = partnerByProject.get(r.project_id);
    if (!partner) return r;
    return { ...r, partner_id: partner.id, partner_name: partner.label, shared_with_partner: sharedIds.has(r.id) };
  });
}

// viewerUsername: when given, rows are limited to what that viewer may see
// (resolveVisibilityScope; only viewAllDepartments sees everything). Omitted,
// the result is unscoped as before, for callers that do their own checks.
export async function searchQuotations(query?: string, viewerUsername?: string): Promise<QuotationRecord[]> {
  return searchQuotationsFiltered({ query, viewerUsername });
}

// Lightweight count for the Dashboard KPI row — avoids loading every
// quotation's full row + creator + follow-up includes just to count how many
// belong to the viewer's own projects.
export async function countQuotationsForProjects(projectIds: string[]): Promise<number> {
  if (!projectIds.length) return 0;
  return db.Quotation.count({ where: { project_id: { [Op.in]: projectIds } } as never });
}

const CSV_COLUMNS: { key: keyof QuotationRecord; header: string }[] = [
  { key: 'quotation_number', header: 'Quotation Number' },
  { key: 'created_at', header: 'Date' },
  { key: 'project_id', header: 'Project ID' },
  { key: 'created_by', header: 'Created By (username)' },
  { key: 'status', header: 'Status' },
  { key: 'prepared_by', header: 'Prepared By' },
  { key: 'prepared_by_phone', header: 'Prepared By Phone' },
  { key: 'prepared_by_email', header: 'Prepared By Email' },
  { key: 'client_name', header: 'Client Name' },
  { key: 'client_company', header: 'Client Company' },
  { key: 'client_email', header: 'Client Email' },
  { key: 'client_phone', header: 'Client Phone' },
  { key: 'project_vertical', header: 'Project Vertical' },
  { key: 'domain_summary', header: 'Domain' },
  { key: 'products_summary', header: 'Products' },
  { key: 'subtotal', header: 'Subtotal' },
  { key: 'markup_percent', header: 'Markup %' },
  { key: 'discount_total', header: 'Discount' },
  { key: 'gst_amount', header: 'GST' },
  { key: 'total', header: 'Total' },
  { key: 'validity_days', header: 'Validity (days)' },
  { key: 'freight_included', header: 'Freight Included' },
  { key: 'installation_included', header: 'Installation Included' },
  { key: 'delivery_period', header: 'Delivery Period (Override)' },
  { key: 'warranty_terms', header: 'Warranty Terms (Override)' },
  { key: 'last_follow_up_at', header: 'Last Follow-Up' }
];

// A cell starting with =, +, -, @, tab or CR opens as a live formula in
// Excel/Sheets when this CSV is downloaded — client_name/client_company/
// prepared_by are free text the client or sales rep typed, so a value like
// `=cmd|'/c calc'!A1` must be neutralized before it reaches the file.
function csvEscape(value: unknown): string {
  let str = String(value ?? '');
  // Only neutralize actual free-text values — a negative number (discount,
  // total) is typeof 'number' and must stay a real negative number in the
  // sheet, not get turned into the text "'-123" by this same guard.
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  if (/[",\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

export async function buildQuotationsCsv(viewerUsername?: string): Promise<string> {
  const records = await searchQuotations(undefined, viewerUsername);
  const header = CSV_COLUMNS.map((c) => csvEscape(c.header)).join(',');
  const rows = records.map((r) => CSV_COLUMNS.map((c) => csvEscape(r[c.key])).join(','));
  return [header, ...rows].join('\r\n') + '\r\n';
}
