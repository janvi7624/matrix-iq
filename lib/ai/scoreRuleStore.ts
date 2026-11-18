import { Op } from 'sequelize';
import { db } from '../db';
import type { RuleOperator, ScoreRule } from '../leadScoring';

// lead_score_rules: read for scoring, written from the admin screen.

function toRule(row: { get(key?: unknown): unknown }): ScoreRule {
  const p = row.get({ plain: true }) as Record<string, unknown>;
  return {
    key: p.key as string,
    label: (p.label as string) ?? '',
    signal: (p.signal as string) ?? '',
    operator: ((p.operator as string) ?? 'present') as RuleOperator,
    comparand: p.comparand,
    weight: Number(p.weight) || 0,
    // DECIMAL — left exactly as node-postgres returned it (a string like
    // '0.600') and parsed inside scoreLead. Coercing here would hide the one
    // place that has to care, and the string form is what the tests pin.
    min_confidence: p.min_confidence as string | number,
    status: (p.status as string) ?? 'active',
    // NULL = company-wide. Returned because a rule is identified by
    // (key, department_id), not by key — an override and its company-wide
    // parent share a key on purpose, and an editor that only knows the key
    // cannot tell them apart.
    department_id: (p.department_id as string) ?? null
  };
}

/**
 * The active rules that apply to a department.
 *
 * Company-wide rules (department_id IS NULL) and that department's own
 * overrides, together — NULL means "every department", which is also why the
 * unique index folds it to a sentinel UUID rather than relying on NULL
 * comparison. A department-specific rule sharing a key with a company-wide
 * one is the override case the index permits, and the later `order` wins when
 * both are returned, so overrides are ordered after.
 */
export async function listScoreRules(departmentId: string | null): Promise<ScoreRule[]> {
  const where = departmentId
    ? { status: 'active', [Op.or]: [{ department_id: null }, { department_id: departmentId }] }
    : { status: 'active', department_id: null };

  const rows = await db.LeadScoreRule.findAll({ where: where as never, order: [['order', 'ASC']] });
  // Company-wide rules (department_id NULL) first, department overrides
  // after, so the override is the later entry when both share a key. Sorted
  // in JS rather than SQL: Postgres puts NULLs LAST in ASC by default, and
  // the NULLS FIRST spelling is awkward to express through Sequelize's order
  // array without a literal.
  return rows
    .map((row) => ({ row, deptSpecific: Boolean((row.get({ plain: true }) as Record<string, unknown>).department_id) }))
    .sort((a, b) => Number(a.deptSpecific) - Number(b.deptSpecific))
    .map(({ row }) => toRule(row));
}

export async function listAllScoreRules(): Promise<ScoreRule[]> {
  const rows = await db.LeadScoreRule.findAll({ order: [['order', 'ASC']] });
  return rows.map(toRule);
}

export interface ScoreRuleInput {
  key: string;
  label: string;
  signal: string;
  operator: RuleOperator;
  comparand?: unknown;
  weight: number;
  minConfidence?: number;
  departmentId?: string | null;
  status?: string;
  order?: number;
}

const VALID_OPERATORS: RuleOperator[] = ['present', 'absent', 'gte', 'lte', 'equals', 'in', 'matches'];

/**
 * Validate an admin-submitted rule.
 *
 * Pure and exported so the route stays a wrapper. Rejects rather than
 * coerces, because a rule silently saved with a weight of 0 or an operator
 * nobody meant is a scoring change that looks like a save.
 *
 * NOTE: no signal whitelist. A signal the engine does not recognise resolves
 * to undefined and contributes nothing — which is the right failure for a
 * typo, and leaves room for new signals without a deploy. What the engine
 * will NOT give you is a message count, whatever you name it.
 */
export function validateScoreRule(input: ScoreRuleInput): { ok: true } | { ok: false; error: string } {
  if (!input.key || !/^[a-z0-9_]{2,60}$/.test(input.key)) {
    return { ok: false, error: 'key must be 2-60 characters of lowercase letters, digits or underscores' };
  }
  if (!input.signal || input.signal.length > 60) return { ok: false, error: 'signal is required' };
  if (!VALID_OPERATORS.includes(input.operator)) {
    return { ok: false, error: `operator must be one of: ${VALID_OPERATORS.join(', ')}` };
  }
  if (!Number.isInteger(input.weight)) return { ok: false, error: 'weight must be a whole number' };
  if (Math.abs(input.weight) > 1000) return { ok: false, error: 'weight must be between -1000 and 1000' };
  if (input.minConfidence !== undefined) {
    if (!Number.isFinite(input.minConfidence) || input.minConfidence < 0 || input.minConfidence > 1) {
      return { ok: false, error: 'minConfidence must be between 0 and 1' };
    }
  }
  if (input.operator === 'matches' && typeof input.comparand === 'string') {
    try {
      new RegExp(input.comparand);
    } catch {
      // Caught at save time rather than at scoring time, where scoreLead
      // swallows it to protect the rest of the score.
      return { ok: false, error: 'comparand is not a valid regular expression' };
    }
  }
  if (input.operator === 'in' && !Array.isArray(input.comparand)) {
    return { ok: false, error: "operator 'in' needs an array comparand" };
  }
  return { ok: true };
}

export async function upsertScoreRule(input: ScoreRuleInput, updatedBy: string): Promise<void> {
  const payload = {
    key: input.key,
    label: input.label || input.key,
    signal: input.signal,
    operator: input.operator,
    comparand: input.comparand ?? {},
    weight: input.weight,
    min_confidence: input.minConfidence ?? 0.6,
    department_id: input.departmentId ?? null,
    status: input.status ?? 'active',
    order: input.order ?? 0,
    updated_by: updatedBy
  };

  const existing = await db.LeadScoreRule.findOne({
    where: { key: input.key, department_id: input.departmentId ?? null } as never
  });

  if (existing) await existing.update(payload as never);
  else await db.LeadScoreRule.create(payload as never);
}
