import { userIdByUsername } from './userIdLookup';
import { Model, Op } from 'sequelize';
import { MarketingRequestComment, MarketingRequestRecord } from './types';
import { db, isUuid, sequelize } from './db';
import { canDeleteMarketingRequest } from './marketingRequestHelpers';

const FIELDS = [
  { name: 'project_id', kind: 'nullable' as const },
  { name: 'title' },
  { name: 'product_category', kind: 'nullable' as const },
  { name: 'request_type', kind: 'nullable' as const },
  { name: 'request_types', kind: 'json' as const },
  { name: 'description' },
  { name: 'additional_info' },
  { name: 'priority' },
  { name: 'needed_by_date', kind: 'nullable' as const },
  { name: 'attachments', kind: 'json' as const },
  { name: 'status' },
  { name: 'marketing_prepared_content' },
  { name: 'marketing_attachments', kind: 'json' as const },
  { name: 'marketing_remarks' },
  { name: 'technical_instructions' },
  { name: 'technical_review_decision' },
  { name: 'technical_remarks' },
  { name: 'technical_reviewed_at', kind: 'nullable' as const },
  { name: 'technical_reviewed_by' },
  { name: 'final_submission_notes' },
  { name: 'final_submission_files', kind: 'json' as const },
  { name: 'timeline', kind: 'json' as const },
  { name: 'deadline_proposal', kind: 'json' as const },
  { name: 'rejection_reason' },
  { name: 'completion_notes' },
  { name: 'delivered_files', kind: 'json' as const },
  { name: 'technical_assigned_to' },
  { name: 'assignment_status' },
  { name: 'assignment_decline_reason' }
];

function isoOrEmpty(value: unknown): string {
  if (!value) return '';
  return value instanceof Date ? value.toISOString() : String(value);
}

function toAttr(value: unknown, kind: string): unknown {
  if (kind === 'nullable') return value === '' || value === undefined ? null : value;
  return value;
}

function commentToRow(comment: MarketingRequestComment, marketingRequestId: string) {
  return {
    marketing_request_id: marketingRequestId,
    at: comment.at ? new Date(comment.at) : new Date(),
    by: comment.by,
    text: comment.text
  };
}

function rowToComment(plain: Record<string, unknown>): MarketingRequestComment {
  return {
    id: plain.id as string,
    at: isoOrEmpty(plain.at),
    by: (plain.by as string) ?? '',
    text: (plain.text as string) ?? ''
  };
}

const creatorInclude = { get model() { return db.User; }, as: 'creator', attributes: ['id', 'username', 'name'] };
const assigneeInclude = { get model() { return db.User; }, as: 'assignee', attributes: ['id', 'username', 'name'] };
const technicalMemberInclude = { get model() { return db.User; }, as: 'technicalMember', attributes: ['id', 'username', 'name'] };
const commentsInclude = { get model() { return db.MarketingRequestComment; }, as: 'comments' };
// Required:false — an internal request has no partner row, and a required
// join would silently drop every internal request from every list.
const partnerInclude = { get model() { return db.Partner; }, as: 'partner', attributes: ['id', 'partner_code', 'company_name'], required: false };
const ALL_INCLUDES = [creatorInclude, assigneeInclude, technicalMemberInclude, commentsInclude, partnerInclude];

function toRecord(row: Model): MarketingRequestRecord {
  const plain = row.get({ plain: true }) as Record<string, unknown>;
  const creatorObj = plain.creator as { id?: string; username?: string; name?: string } | null;
  const assigneeObj = plain.assignee as { id?: string; username?: string; name?: string } | null;
  const technicalObj = plain.technicalMember as { id?: string; username?: string; name?: string } | null;
  const partnerObj = plain.partner as { id?: string; partner_code?: string; company_name?: string } | null;

  const record: Record<string, unknown> = {
    id: plain.id,
    created_at: isoOrEmpty(plain.createdAt),
    created_by: creatorObj?.username || '',
    creator_name: creatorObj?.name || creatorObj?.username || '',
    assigned_to: assigneeObj?.username || '',
    assigned_to_id: (plain.assigned_to_id as string) || assigneeObj?.id || '',
    assigned_to_name: assigneeObj?.name || assigneeObj?.username || '',
    technical_member_id: (plain.technical_assigned_to_id as string) || technicalObj?.id || '',
    technical_member_username: technicalObj?.username || (plain.technical_assigned_to as string) || '',
    technical_member_name: technicalObj?.name || technicalObj?.username || (plain.technical_assigned_to as string) || '',
    updated_at: isoOrEmpty(plain.updatedAt),
    partner_id: (plain.partner_id as string) || partnerObj?.id || '',
    partner_company: partnerObj?.company_name || '',
    partner_code: partnerObj?.partner_code || '',
    comments: (Array.isArray(plain.comments) ? (plain.comments as Record<string, unknown>[]) : [])
      .map(rowToComment)
      .sort((a, b) => (a.at < b.at ? -1 : 1))
  };

  for (const { name, kind = 'string' } of FIELDS) {
    const raw = plain[name];
    if (kind === 'nullable') record[name] = raw ?? '';
    else if (kind === 'json') record[name] = name === 'timeline' || name === 'deadline_proposal' ? (raw ?? null) : (raw ?? []);
    else record[name] = raw ?? '';
  }

  // Backwards compatibility for product category if string was stored in product_categories array
  if (!record.product_category && Array.isArray(plain.product_categories) && plain.product_categories.length > 0) {
    record.product_category = plain.product_categories[0];
  }

  return record as unknown as MarketingRequestRecord;
}

// A draft (status 'draft', see lib/entryDraft.ts) belongs to its author
// alone until it is submitted, so every read here leaves drafts out unless
// the caller explicitly asks for them — the dashboards, counts, queues,
// scoring and every [id] action route then never see one.
const NOT_DRAFT = { status: { [Op.ne]: 'draft' } };

async function readAll(): Promise<MarketingRequestRecord[]> {
  const rows = await db.MarketingRequest.findAll({ where: NOT_DRAFT as never, include: ALL_INCLUDES, order: [['created_at', 'DESC']] });
  return rows.map(toRecord);
}

/** The submitted requests this viewer may see. Shared by the list and the menu badge (lib/menuBadges.ts). */
export function visibleRequestsWhere(userId: string, viewerIsPrivilegedOrReviewer: boolean, draftScope: Record<string | symbol, unknown> = NOT_DRAFT): Record<string | symbol, unknown> {
  if (viewerIsPrivilegedOrReviewer) return draftScope;
  return {
    [Op.and]: [
      {
        [Op.or]: [
          { created_by: userId },
          { assigned_to_id: userId },
          { technical_assigned_to_id: userId }
        ]
      },
      draftScope
    ]
  };
}

/**
 * includeDrafts: 'own' adds the viewer's own drafts, 'all' every draft (for
 * admins). Only the list page asks; everything else gets submitted requests.
 */
async function list(viewerUsername: string, viewerIsPrivilegedOrReviewer: boolean, opts: { includeDrafts?: 'own' | 'all' } = {}): Promise<MarketingRequestRecord[]> {
  const knownId = await userIdByUsername(viewerUsername);
  const userId = knownId ?? '00000000-0000-0000-0000-000000000000';
  const draftScope = opts.includeDrafts === 'all'
    ? {}
    : opts.includeDrafts === 'own'
      ? { [Op.or]: [NOT_DRAFT, { created_by: userId }] }
      : NOT_DRAFT;

  const rows = await db.MarketingRequest.findAll({
    where: visibleRequestsWhere(userId, viewerIsPrivilegedOrReviewer, draftScope) as never,
    include: ALL_INCLUDES,
    order: [['created_at', 'DESC']]
  });
  return rows.map(toRecord);
}

/** One request by id, drafts included — callers decide who may see it. */
async function findById(id: string): Promise<MarketingRequestRecord | null> {
  if (!isUuid(id)) return null;
  const row = await db.MarketingRequest.findByPk(id, { include: ALL_INCLUDES });
  return row ? toRecord(row) : null;
}

async function create(record: MarketingRequestRecord): Promise<MarketingRequestRecord> {
  const attrs: Record<string, unknown> = {};
  for (const { name, kind = 'string' } of FIELDS) attrs[name] = toAttr((record as unknown as Record<string, unknown>)[name], kind);

  const creator = await db.User.findOne({ where: { username: record.created_by } as never });
  const assignee = record.assigned_to ? await db.User.findOne({ where: { username: record.assigned_to } as never }) : null;
  const technicalMember = record.technical_member_id
    ? await db.User.findByPk(record.technical_member_id)
    : record.technical_member_username
      ? await db.User.findOne({ where: { username: record.technical_member_username } as never })
      : null;

  return sequelize.transaction(async (t) => {
    const row = await db.MarketingRequest.create(
      {
        ...attrs,
        created_by: creator ? creator.get('id') : null,
        // Set once, at creation. Kept out of FIELDS on purpose — FIELDS also
        // drives update(), and a request's origin must never be patchable.
        partner_id: record.partner_id || null,
        assigned_to_id: assignee ? assignee.get('id') : (record.assigned_to_id || null),
        technical_assigned_to_id: technicalMember ? technicalMember.get('id') : (record.technical_member_id || null),
        technical_assigned_to: technicalMember ? technicalMember.get('name') || technicalMember.get('username') : record.technical_member_name || ''
      } as never,
      { transaction: t }
    );

    if (record.comments?.length) {
      await db.MarketingRequestComment.bulkCreate(record.comments.map((c) => commentToRow(c, row.get('id') as string)) as never, { transaction: t });
    }
    const withAssoc = await db.MarketingRequest.findByPk(row.get('id') as string, { include: ALL_INCLUDES, transaction: t });
    return toRecord(withAssoc as Model);
  });
}

async function assign(id: string, assigneeId: string | null): Promise<MarketingRequestRecord | null> {
  if (!isUuid(id)) return null;
  const row = await db.MarketingRequest.findByPk(id);
  if (!row) return null;
  const currentStatus = row.get('status') as string;
  const newStatus = assigneeId && currentStatus === 'submitted' ? 'marketing_in_progress' : currentStatus;
  await row.update({ assigned_to_id: assigneeId, status: newStatus } as never);
  const withAssoc = await db.MarketingRequest.findByPk(id, { include: ALL_INCLUDES });
  return toRecord(withAssoc as Model);
}

async function update(id: string, patch: Partial<MarketingRequestRecord>): Promise<MarketingRequestRecord | null> {
  if (!isUuid(id)) return null;
  const row = await db.MarketingRequest.findByPk(id);
  if (!row) return null;

  return sequelize.transaction(async (t) => {
    const attrs: Record<string, unknown> = {};
    const patchObj = patch as unknown as Record<string, unknown>;
    for (const { name, kind = 'string' } of FIELDS) {
      if (name in patchObj) attrs[name] = toAttr(patchObj[name], kind);
    }

    if (patch.assigned_to_id !== undefined) {
      attrs.assigned_to_id = patch.assigned_to_id || null;
    }
    if (patch.technical_member_id !== undefined) {
      attrs.technical_assigned_to_id = patch.technical_member_id || null;
      if (patch.technical_member_name) {
        attrs.technical_assigned_to = patch.technical_member_name;
      }
    }

    await row.update(attrs as never, { transaction: t });

    if (patch.comments) {
      await db.MarketingRequestComment.destroy({ where: { marketing_request_id: id } as never, transaction: t });
      if (patch.comments.length) {
        await db.MarketingRequestComment.bulkCreate(patch.comments.map((c) => commentToRow(c, id)) as never, { transaction: t });
      }
    }

    const withAssoc = await db.MarketingRequest.findByPk(id, { include: ALL_INCLUDES, transaction: t });
    return toRecord(withAssoc as Model);
  });
}

/**
 * Same write path as update(), but only applies the patch if `guardField`
 * still equals `expectedValue` at write time — a row lock closes the TOCTOU
 * window between a route's status check and its write, so two concurrent
 * requests (double-click, retried request, or two different actions racing
 * the same status, e.g. approve vs reject) can't both succeed.
 */
async function updateGuarded(
  id: string,
  guardField: 'status' | 'assignment_status',
  expectedValue: string,
  patch: Partial<MarketingRequestRecord>
): Promise<{ ok: true; record: MarketingRequestRecord } | { ok: false }> {
  if (!isUuid(id)) return { ok: false };

  return sequelize.transaction(async (t) => {
    const row = await db.MarketingRequest.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!row) return { ok: false };
    if ((row.get(guardField) as string) !== expectedValue) return { ok: false };

    const attrs: Record<string, unknown> = {};
    const patchObj = patch as unknown as Record<string, unknown>;
    for (const { name, kind = 'string' } of FIELDS) {
      if (name in patchObj) attrs[name] = toAttr(patchObj[name], kind);
    }
    if (patch.assigned_to_id !== undefined) attrs.assigned_to_id = patch.assigned_to_id || null;

    await row.update(attrs as never, { transaction: t });
    const withAssoc = await db.MarketingRequest.findByPk(id, { include: ALL_INCLUDES, transaction: t });
    return { ok: true, record: toRecord(withAssoc as Model) };
  });
}

async function remove(id: string, viewerUsername: string, viewerRole: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const row = await db.MarketingRequest.findByPk(id, { include: ALL_INCLUDES });
  if (!row) return false;
  // Requester or admin only — see canDeleteMarketingRequest.
  const creatorUsername = toRecord(row).created_by;
  if (!canDeleteMarketingRequest({ username: viewerUsername, role: viewerRole }, { created_by: creatorUsername })) return false;
  await row.destroy();
  return true;
}

/**
 * Every marketing request raised by ONE partner.
 *
 * partner_id is mandatory here, not optional — this is the Layer 3 scoping
 * the whole portal rests on. Callers pass a partnerId resolved from
 * getPartnerViewer(), never from a request body.
 */
async function listForPartner(partnerId: string): Promise<MarketingRequestRecord[]> {
  if (!isUuid(partnerId)) return [];
  const rows = await db.MarketingRequest.findAll({
    where: { partner_id: partnerId } as never,
    include: ALL_INCLUDES,
    order: [['created_at', 'DESC']]
  });
  return rows.map(toRecord);
}

/** One request, but only if it belongs to this partner. Returns null otherwise. */
async function findForPartner(id: string, partnerId: string): Promise<MarketingRequestRecord | null> {
  if (!isUuid(id) || !isUuid(partnerId)) return null;
  const row = await db.MarketingRequest.findOne({
    where: { id, partner_id: partnerId } as never,
    include: ALL_INCLUDES
  });
  return row ? toRecord(row) : null;
}

export const marketingRequestStore = { list, findById, create, update, updateGuarded, remove, readAll, assign, listForPartner, findForPartner };
