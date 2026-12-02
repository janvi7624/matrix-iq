import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The three fixes to the admin screens.

vi.mock('../../lib/db', () => ({
  db: { KnowledgeEntry: { findByPk: vi.fn() }, LeadScoreRule: { findOne: vi.fn(), create: vi.fn(), findAll: vi.fn() } },
  isUuid: () => true
}));

import { db } from '../../lib/db';
import { isContentEdit, updateKnowledgeDraft } from '../../lib/ai/knowledgeStore';
import { upsertScoreRule } from '../../lib/ai/scoreRuleStore';

const entryFindByPk = db.KnowledgeEntry.findByPk as unknown as ReturnType<typeof vi.fn>;
const ruleFindOne = db.LeadScoreRule.findOne as unknown as ReturnType<typeof vi.fn>;
const ruleCreate = db.LeadScoreRule.create as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.clearAllMocks());

/** A knowledge row whose update() records the patch it was given. */
function knowledgeRow(status: string) {
  const patches: Record<string, unknown>[] = [];
  const row = {
    get: (key?: unknown) => {
      if (key === 'status') return status;
      if (key === 'title') return 'Existing title';
      if (key === 'body') return 'Existing body';
      if (key === 'version') return 1;
      return undefined;
    },
    update: async (patch: Record<string, unknown>) => {
      patches.push(patch);
    }
  };
  return { row, patches };
}

describe('fix 2 — editing an approved entry un-approves it', () => {
  it('classifies which fields are content', () => {
    // Content is what the model would READ. Dates are not.
    expect(isContentEdit({ title: 'x' })).toBe(true);
    expect(isContentEdit({ body: 'x' })).toBe(true);
    expect(isContentEdit({ kind: 'spec' })).toBe(true);
    expect(isContentEdit({ attributes: { a: '1' } })).toBe(true);
    expect(isContentEdit({ reviewBy: '2027-01-01' })).toBe(false);
    expect(isContentEdit({ effectiveFrom: '2027-01-01' })).toBe(false);
    expect(isContentEdit({})).toBe(false);
  });

  it('sends an APPROVED entry back to draft on a body edit', async () => {
    // The hole this closes: approval is what lets text reach a prompt, so
    // editing in place meant the approved flag survived while the words
    // under it changed — an innocuous FAQ could be rewritten into a price
    // nobody signed off, and the analysis would cite it as approved.
    const { row, patches } = knowledgeRow('approved');
    entryFindByPk.mockResolvedValue(row);

    const result = await updateKnowledgeDraft('k1', { body: 'a completely different price' });

    expect(result).toEqual({ ok: true, unapproved: true });
    expect(patches[0].status).toBe('draft');
    // Cleared with it: an entry reading as approved-by-someone while sitting
    // in draft would be its own small lie.
    expect(patches[0].approved_at).toBeNull();
    expect(patches[0].approved_by_id).toBeNull();
  });

  it('does NOT un-approve for a review-date change', async () => {
    // Extending a review date does not rewrite what the model reads, so
    // charging a re-approval for it would silently pull the entry out of
    // every prompt until somebody noticed.
    const { row, patches } = knowledgeRow('approved');
    entryFindByPk.mockResolvedValue(row);

    const result = await updateKnowledgeDraft('k1', { reviewBy: '2027-06-30' });

    expect(result).toEqual({ ok: true, unapproved: false });
    expect(patches[0].status).toBeUndefined();
    expect(patches[0].review_by).toBe('2027-06-30');
  });

  it('leaves a draft as a draft, reporting no un-approval', async () => {
    const { row, patches } = knowledgeRow('draft');
    entryFindByPk.mockResolvedValue(row);

    const result = await updateKnowledgeDraft('k1', { body: 'edited' });

    expect(result).toEqual({ ok: true, unapproved: false });
    expect(patches[0].status).toBeUndefined();
  });

  it('recomputes the token estimate when the text changes', async () => {
    const { row, patches } = knowledgeRow('approved');
    entryFindByPk.mockResolvedValue(row);

    await updateKnowledgeDraft('k1', { body: 'x'.repeat(400) });
    expect(Number(patches[0].token_estimate)).toBeGreaterThan(0);
  });

  it('reports not-found rather than throwing', async () => {
    entryFindByPk.mockResolvedValue(null);
    expect(await updateKnowledgeDraft('missing', { body: 'x' })).toEqual({ ok: false, unapproved: false });
  });
});

describe('fix 3 — a rule is identified by key AND department', () => {
  it('looks up the OVERRIDE when a departmentId is given', async () => {
    ruleFindOne.mockResolvedValue(null);
    ruleCreate.mockResolvedValue({ get: () => 'new-id' });

    await upsertScoreRule(
      {
        key: 'budget_stated',
        label: 'Budget stated',
        signal: 'requirements.budget',
        operator: 'present',
        weight: 25,
        departmentId: 'dept-robotics'
      },
      'u-admin'
    );

    // The bug: the view sent no departmentId, so this lookup was
    // { key, department_id: null } and the save hit the COMPANY-WIDE rule
    // however the override row had been edited.
    expect(ruleFindOne.mock.calls[0][0].where).toEqual({
      key: 'budget_stated',
      department_id: 'dept-robotics'
    });
    expect(ruleCreate.mock.calls[0][0].department_id).toBe('dept-robotics');
    expect(ruleCreate.mock.calls[0][0].weight).toBe(25);
  });

  it('looks up the company-wide rule when no department is given', async () => {
    ruleFindOne.mockResolvedValue(null);
    ruleCreate.mockResolvedValue({ get: () => 'new-id' });

    await upsertScoreRule(
      { key: 'budget_stated', label: 'Budget stated', signal: 'requirements.budget', operator: 'present', weight: 10 },
      'u-admin'
    );

    expect(ruleFindOne.mock.calls[0][0].where).toEqual({ key: 'budget_stated', department_id: null });
    expect(ruleCreate.mock.calls[0][0].department_id).toBeNull();
  });

  it('updates in place when the (key, department) pair already exists', async () => {
    const patches: Record<string, unknown>[] = [];
    ruleFindOne.mockResolvedValue({
      get: () => undefined,
      update: async (patch: Record<string, unknown>) => {
        patches.push(patch);
      }
    });

    await upsertScoreRule(
      {
        key: 'budget_stated',
        label: 'Budget stated',
        signal: 'requirements.budget',
        operator: 'present',
        weight: 30,
        departmentId: 'dept-av'
      },
      'u-admin'
    );

    expect(ruleCreate).not.toHaveBeenCalled();
    expect(patches[0].weight).toBe(30);
    expect(patches[0].department_id).toBe('dept-av');
  });

  it('two rules sharing a key are distinct records', async () => {
    // Which is the whole point of lead_score_rules_key_dept_uq being on
    // (key, COALESCE(department_id, zero-uuid)) rather than on key alone.
    ruleFindOne.mockResolvedValue(null);
    ruleCreate.mockResolvedValue({ get: () => 'id' });

    const base = { key: 'timeline_near', label: 'T', signal: 'requirements.timeline_days', operator: 'lte' as const, comparand: 30, weight: 20 };
    await upsertScoreRule(base, 'u');
    await upsertScoreRule({ ...base, weight: 35, departmentId: 'dept-robotics' }, 'u');

    expect(ruleFindOne.mock.calls[0][0].where.department_id).toBeNull();
    expect(ruleFindOne.mock.calls[1][0].where.department_id).toBe('dept-robotics');
    expect(ruleCreate).toHaveBeenCalledTimes(2);
  });
});
