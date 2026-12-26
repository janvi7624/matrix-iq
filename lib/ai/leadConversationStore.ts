import { Op, type Transaction } from 'sequelize';
import { db } from '../db';
import type { KnowledgePackEntry, RetrievalMode } from './analyzeLead';

// Two reads the analysis needs: the lead's conversation, and the department's
// approved knowledge.

export interface InteractionRecord {
  id: string;
  lead_id: string;
  channel: string;
  direction: string;
  body: string;
  author: string;
  occurred_at: string;
  language: string;
  created_at: string;
}

function toInteraction(row: { get(key?: unknown): unknown }): InteractionRecord {
  const p = row.get({ plain: true }) as Record<string, unknown>;
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ''));
  return {
    id: p.id as string,
    lead_id: p.lead_id as string,
    channel: (p.channel as string) ?? '',
    direction: (p.direction as string) ?? '',
    body: (p.body as string) ?? '',
    author: (p.author as string) ?? '',
    occurred_at: iso(p.occurred_at),
    language: (p.language as string) ?? '',
    created_at: iso(p.createdAt)
  };
}

export async function listInteractions(leadId: string): Promise<InteractionRecord[]> {
  const rows = await db.LeadInteraction.findAll({
    where: { lead_id: leadId } as never,
    order: [['occurred_at', 'ASC']]
  });
  return rows.map(toInteraction);
}

export interface CreateInteractionInput {
  leadId: string;
  channel: string;
  direction: string;
  body: string;
  author?: string;
  authorUserId?: string | null;
  occurredAt?: Date;
  language?: string;
  createdBy?: string | null;
}

export async function createInteraction(input: CreateInteractionInput, transaction?: Transaction): Promise<InteractionRecord> {
  const row = await db.LeadInteraction.create({
    lead_id: input.leadId,
    channel: input.channel,
    direction: input.direction,
    body: input.body,
    author: input.author ?? null,
    author_user_id: input.authorUserId ?? null,
    occurred_at: input.occurredAt ?? new Date(),
    language: input.language ?? '',
    created_by: input.createdBy ?? null
  } as never, { transaction });
  return toInteraction(row);
}

/**
 * The conversation, as the model will see it.
 *
 * leads.notes, call_remark and meta_raw_field_data are projected in as
 * VIRTUAL entries rather than copied into lead_interactions. Copying would
 * give one sentence two homes and they would drift the first time somebody
 * edited a note; projecting means the lead row stays the single source and
 * this assembler is the only thing that has to know both shapes.
 */
export async function buildConversationText(leadId: string): Promise<string> {
  const [interactions, leadRow] = await Promise.all([
    listInteractions(leadId),
    db.Lead.findOne({
      where: { id: leadId } as never,
      attributes: ['notes', 'call_remark', 'meta_raw_field_data', 'createdAt']
    })
  ]);

  const parts: string[] = [];

  if (leadRow) {
    const p = leadRow.get({ plain: true }) as Record<string, unknown>;
    const raw = p.meta_raw_field_data;
    if (Array.isArray(raw) && raw.length) {
      // Arbitrary text a stranger typed into a Facebook form — the most
      // genuinely hostile input in this whole feature.
      const fields = raw
        .map((f) => {
          const entry = f as { name?: unknown; values?: unknown };
          const values = Array.isArray(entry.values) ? entry.values.join(', ') : '';
          return `${String(entry.name ?? '')}: ${values}`;
        })
        .filter((line) => line.trim() !== ':');
      if (fields.length) parts.push(`[web form]\n${fields.join('\n')}`);
    }
    if (typeof p.notes === 'string' && p.notes.trim()) parts.push(`[internal note]\n${p.notes.trim()}`);
    if (typeof p.call_remark === 'string' && p.call_remark.trim()) {
      parts.push(`[call remark]\n${p.call_remark.trim()}`);
    }
  }

  for (const i of interactions) {
    const who = i.author ? ` — ${i.author}` : '';
    parts.push(`[${i.channel} ${i.direction}${who}]\n${i.body}`);
  }

  return parts.join('\n\n');
}

/**
 * The approved knowledge pack for a department, within the token budget.
 *
 * Full-pack when it fits; otherwise the caller is told it did not, because
 * the day a department's knowledge outgrows its budget is the day answer
 * quality changes for a reason nobody can see unless ai_runs records it.
 *
 * The FTS fallback is not implemented here yet — this returns the highest
 * token_estimate entries trimmed to budget and reports 'fts_fallback' so the
 * signal is honest about which path ran. Ranking by relevance needs the
 * conversation's terms and a tsquery; that is the next piece, and labelling
 * the trimmed pack as a full pack would have hidden the need for it.
 */
export async function loadApprovedKnowledge(
  departmentId: string,
  tokenBudget: number,
  today = new Date().toISOString().slice(0, 10)
): Promise<{ entries: KnowledgePackEntry[]; mode: RetrievalMode }> {
  const rows = await db.KnowledgeEntry.findAll({
    where: {
      department_id: departmentId,
      status: 'approved',
      [Op.or]: [{ effective_from: null }, { effective_from: { [Op.lte]: today } }]
    } as never,
    order: [['updatedAt', 'DESC']]
  });

  const all: KnowledgePackEntry[] = rows.map((row) => {
    const p = row.get({ plain: true }) as Record<string, unknown>;
    const reviewBy = p.review_by ? String(p.review_by) : '';
    return {
      id: p.id as string,
      title: (p.title as string) ?? '',
      body: (p.body as string) ?? '',
      token_estimate: Number(p.token_estimate) || 0,
      // Past its review date: included, and labelled. Dropping it would
      // quietly make the AI dumber; flagging it makes somebody fix the entry.
      stale: Boolean(reviewBy && reviewBy < today)
    };
  });

  const total = all.reduce((sum, e) => sum + e.token_estimate, 0);
  if (total <= tokenBudget) return { entries: all, mode: 'full_pack' };

  const packed: KnowledgePackEntry[] = [];
  let used = 0;
  for (const entry of all) {
    if (used + entry.token_estimate > tokenBudget) continue;
    packed.push(entry);
    used += entry.token_estimate;
  }
  return { entries: packed, mode: 'fts_fallback' };
}
