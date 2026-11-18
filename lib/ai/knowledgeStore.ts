import { db } from '../db';
import { estimateTokens } from './prompt';

// knowledge_entries: the admin side. The analysis side's read is
// loadApprovedKnowledge in lib/ai/leadConversationStore.ts.

export interface KnowledgeEntryRecord {
  id: string;
  department_id: string;
  title: string;
  body: string;
  kind: string;
  status: string;
  version: number;
  effective_from: string;
  review_by: string;
  token_estimate: number;
  attributes: Record<string, unknown>;
  approved_at: string;
  created_at: string;
  /** Derived, not stored: past its review date. */
  stale: boolean;
}

function toRecord(row: { get(key?: unknown): unknown }, today: string): KnowledgeEntryRecord {
  const p = row.get({ plain: true }) as Record<string, unknown>;
  const str = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? String(v) : '');
  const reviewBy = p.review_by ? String(p.review_by) : '';
  return {
    id: p.id as string,
    department_id: (p.department_id as string) ?? '',
    title: (p.title as string) ?? '',
    body: (p.body as string) ?? '',
    kind: (p.kind as string) ?? '',
    status: (p.status as string) ?? '',
    version: Number(p.version) || 1,
    effective_from: p.effective_from ? String(p.effective_from) : '',
    review_by: reviewBy,
    token_estimate: Number(p.token_estimate) || 0,
    attributes: (p.attributes as Record<string, unknown>) ?? {},
    approved_at: str(p.approved_at),
    created_at: str(p.createdAt),
    stale: Boolean(reviewBy && reviewBy < today)
  };
}

const today = () => new Date().toISOString().slice(0, 10);

export async function listKnowledge(departmentIds: string[] | null): Promise<KnowledgeEntryRecord[]> {
  // null means "every department" — only an AI admin gets that.
  const where = departmentIds ? ({ department_id: departmentIds } as never) : ({} as never);
  const rows = await db.KnowledgeEntry.findAll({ where, order: [['updatedAt', 'DESC']] });
  const stamp = today();
  return rows.map((row) => toRecord(row, stamp));
}

export interface KnowledgeInput {
  departmentId: string;
  title: string;
  body: string;
  kind: string;
  reviewBy?: string;
  effectiveFrom?: string;
  attributes?: Record<string, unknown>;
}

/**
 * Create a DRAFT. Never an approved entry.
 *
 * The status is not a parameter: approval is a separate, audited act by
 * someone who may approve for that department, and letting a create call
 * declare itself approved would route straight past that.
 *
 * token_estimate is computed here rather than at read time, because the
 * budget packer needs to sum it across entries without rendering them all
 * first.
 */
export async function createKnowledgeDraft(input: KnowledgeInput, createdBy: string): Promise<string> {
  const row = await db.KnowledgeEntry.create({
    department_id: input.departmentId,
    title: input.title,
    body: input.body,
    kind: input.kind,
    status: 'draft',
    review_by: input.reviewBy || null,
    effective_from: input.effectiveFrom || null,
    attributes: input.attributes ?? {},
    token_estimate: estimateTokens(`${input.title}\n${input.body}`),
    owner_id: createdBy,
    created_by: createdBy
  } as never);
  return row.get('id') as string;
}

/** The fields whose change invalidates an approval. */
const CONTENT_FIELDS = ['title', 'body', 'kind', 'attributes'] as const;

export function isContentEdit(input: Partial<KnowledgeInput>): boolean {
  return CONTENT_FIELDS.some((field) => input[field] !== undefined);
}

/**
 * Edit an entry. A CONTENT edit to an APPROVED entry sends it back to draft.
 *
 * This was a hole: approval is what lets text reach a prompt, and editing in
 * place meant the approved flag survived while the words under it changed.
 * Someone could approve a harmless FAQ and then rewrite its body into a price
 * nobody signed off, and the analysis would cite it as approved knowledge.
 *
 * Only CONTENT counts. Moving review_by or effective_from does not rewrite
 * what the model would read, so those do not cost a re-approval — otherwise
 * extending a review date would silently pull an entry out of every prompt
 * until someone noticed.
 *
 * Returns what happened, so the caller can tell the user rather than
 * silently changing the entry's status under them.
 */
export async function updateKnowledgeDraft(
  id: string,
  input: Partial<KnowledgeInput>
): Promise<{ ok: boolean; unapproved: boolean }> {
  const row = await db.KnowledgeEntry.findByPk(id);
  if (!row) return { ok: false, unapproved: false };

  const wasApproved = row.get('status') === 'approved';
  const unapproved = wasApproved && isContentEdit(input);

  const patch: Record<string, unknown> = {};
  if (unapproved) {
    patch.status = 'draft';
    // Cleared along with the status: leaving them set would show an entry
    // that reads as approved-by-someone while sitting in draft.
    patch.approved_at = null;
    patch.approved_by_id = null;
  }
  if (input.title !== undefined) patch.title = input.title;
  if (input.body !== undefined) patch.body = input.body;
  if (input.kind !== undefined) patch.kind = input.kind;
  if (input.reviewBy !== undefined) patch.review_by = input.reviewBy || null;
  if (input.effectiveFrom !== undefined) patch.effective_from = input.effectiveFrom || null;
  if (input.attributes !== undefined) patch.attributes = input.attributes;
  if (patch.title !== undefined || patch.body !== undefined) {
    patch.token_estimate = estimateTokens(`${input.title ?? row.get('title')}\n${input.body ?? row.get('body')}`);
  }

  await row.update(patch as never);
  return { ok: true, unapproved };
}

/**
 * Approve, archive, or send back to draft.
 *
 * Bumps `version` on approval so a re-approved entry is distinguishable from
 * the one an assessment cited last week — citations record ids, and an entry
 * silently rewritten under a stable id would make a past analysis look as
 * though it cited text it never saw.
 */
export async function setKnowledgeStatus(
  id: string,
  status: 'draft' | 'approved' | 'archived',
  approvedBy: string
): Promise<boolean> {
  const row = await db.KnowledgeEntry.findByPk(id);
  if (!row) return false;

  const patch: Record<string, unknown> = { status };
  if (status === 'approved') {
    patch.approved_by_id = approvedBy;
    patch.approved_at = new Date();
    patch.version = (Number(row.get('version')) || 1) + 1;
  }
  await row.update(patch as never);
  return true;
}

export async function findKnowledgeDepartment(id: string): Promise<string | null> {
  const row = await db.KnowledgeEntry.findByPk(id, { attributes: ['department_id'] });
  const value = row?.get('department_id');
  return typeof value === 'string' ? value : null;
}

export interface KnowledgeConflict {
  department_id: string;
  attribute: string;
  values: { entryId: string; title: string; value: string }[];
}

/**
 * Two APPROVED entries in the same department giving different values for the
 * same attribute.
 *
 * Pure, and exported separately from the query, because the honest part of
 * this feature is knowing how much of it is working: it can only compare
 * attributes somebody filled in, and `attributes` is a hand-edited JSONB
 * field. An empty result therefore means EITHER "no conflicts" OR "nothing to
 * compare", and those must not look the same — which is why
 * detectConflicts also reports how many entries carried no attributes at all.
 */
export function detectConflicts(
  entries: Pick<KnowledgeEntryRecord, 'id' | 'title' | 'department_id' | 'status' | 'attributes'>[]
): { conflicts: KnowledgeConflict[]; comparable: number; withoutAttributes: number } {
  const approved = entries.filter((e) => e.status === 'approved');
  const withoutAttributes = approved.filter((e) => Object.keys(e.attributes ?? {}).length === 0).length;

  const byDeptAttr = new Map<string, { entryId: string; title: string; value: string }[]>();
  for (const entry of approved) {
    for (const [attribute, raw] of Object.entries(entry.attributes ?? {})) {
      const key = `${entry.department_id}::${attribute}`;
      const value = typeof raw === 'string' ? raw : JSON.stringify(raw);
      const bucket = byDeptAttr.get(key);
      if (bucket) bucket.push({ entryId: entry.id, title: entry.title, value });
      else byDeptAttr.set(key, [{ entryId: entry.id, title: entry.title, value }]);
    }
  }

  const conflicts: KnowledgeConflict[] = [];
  for (const [key, values] of byDeptAttr) {
    const distinct = new Set(values.map((v) => v.value));
    if (distinct.size < 2) continue;
    const [department_id, attribute] = key.split('::');
    conflicts.push({ department_id, attribute, values });
  }

  return {
    conflicts: conflicts.sort((a, b) => a.attribute.localeCompare(b.attribute)),
    comparable: approved.length - withoutAttributes,
    withoutAttributes
  };
}
