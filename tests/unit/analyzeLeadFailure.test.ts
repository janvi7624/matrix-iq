import { describe, it, expect } from 'vitest';
import { analyzeLead, type AnalyzeDeps, type LeadFacts } from '../../lib/ai/analyzeLead';
import { AI_SETTINGS_DEFAULTS, type AIProvider, type AiSettings } from '../../lib/ai/types';
import { canReadLeadInteractions, INTERACTION_ACCESS_PLAN } from '../../lib/ai/interactionAccess';
import type { VisibilityScope } from '../../lib/departmentScope';
import type { ScoreRule } from '../../lib/leadScoring';

// Review items 1-4: the lock is always released, the flag is checked before
// the claim, a failure does not destroy a good assessment, and change C's
// read rule.

const RULES: ScoreRule[] = [
  { key: 'intent_enquiry', label: 'General enquiry', signal: 'intent', operator: 'equals', comparand: 'enquiry', weight: 5, min_confidence: '0.600' }
];

const LEAD: LeadFacts = {
  id: 'lead-1',
  departmentId: 'dept-robotics',
  summary: 'QA_TEST_ Hiren Patel',
  hasContact: true
};

const GOOD_OUTPUT = {
  summary: 'Wants three units.',
  intent: 'enquiry',
  intent_confidence: 0.9,
  requirements: {},
  suggested_owner_role: 'user',
  next_best_action: 'Call back.',
  suggested_reply: 'Thanks…',
  citations: ['k1'],
  open_questions: 0
};

interface Rec {
  claims: number;
  finished: { runId: string; patch: Record<string, unknown> }[];
  assessments: Record<string, unknown>[];
  hasCurrentCalls: number;
}

function makeDeps(
  overrides: Partial<AnalyzeDeps> = {},
  options: { settings?: Partial<AiSettings>; reply?: unknown; hasCurrent?: boolean } = {}
): { deps: AnalyzeDeps; rec: Rec } {
  const rec: Rec = { claims: 0, finished: [], assessments: [], hasCurrentCalls: 0 };

  const provider: AIProvider = {
    name: 'anthropic',
    model: 'claude-opus-5-5',
    available: () => true,
    complete: async (_req, sanitize) => {
      const raw = options.reply === undefined ? GOOD_OUTPUT : options.reply;
      const data = raw === null ? null : sanitize(raw);
      const ok = data !== null;
      return {
        ok,
        data: ok ? data : null,
        status: ok ? 'ok' : 'schema_invalid',
        usage: { promptTokens: 10, completionTokens: 2 },
        usageUnknown: false,
        latencyMs: 5,
        provider: 'anthropic',
        model: 'claude-opus-5-5',
        errorMessage: ok ? '' : 'rejected',
        attempts: 1
      };
    }
  };

  const deps: AnalyzeDeps = {
    settings: {
      ...AI_SETTINGS_DEFAULTS,
      enabled: true,
      enabledDepartmentIds: ['dept-robotics'],
      realLeadDataApprovedProviders: ['anthropic'],
      ...options.settings
    },
    claimRun: async () => {
      rec.claims += 1;
      return { claimed: true, runId: 'run-1' };
    },
    finishRun: async (runId, patch) => {
      rec.finished.push({ runId, patch });
    },
    loadLead: async () => LEAD,
    loadKnowledge: async () => ({ entries: [{ id: 'k1', title: 'T', body: 'B', token_estimate: 1 }], mode: 'full_pack' }),
    loadConversation: async () => 'we need 3 units',
    loadRules: async () => RULES,
    resolveProvider: () => ({ provider, substituted: false, reason: '' }),
    hasCurrentAssessment: async () => {
      rec.hasCurrentCalls += 1;
      return Boolean(options.hasCurrent);
    },
    saveAssessment: async (input) => {
      rec.assessments.push(input);
    },
    systemPrompt: () => 'Analyse.',
    promptVersion: 'v1',
    ...overrides
  };

  return { deps, rec };
}

const BOOM = () => {
  throw new Error('connection terminated unexpectedly');
};

describe('item 1 — once claimed, the lock is ALWAYS released', () => {
  // `options` is set only where the thrower sits on the FAILURE path:
  // hasCurrentAssessment is never consulted by a successful run, so without
  // a rejected reply that row would assert against a path it cannot reach.
  const throwers: [string, Partial<AnalyzeDeps>, { reply?: unknown }][] = [
    ['loadKnowledge', { loadKnowledge: async () => BOOM() }, {}],
    ['loadConversation', { loadConversation: async () => BOOM() }, {}],
    ['loadRules', { loadRules: async () => BOOM() }, {}],
    ['saveAssessment', { saveAssessment: async () => BOOM() }, {}],
    [
      'hasCurrentAssessment',
      { hasCurrentAssessment: async () => BOOM() },
      { reply: { intent: 'nonsense' } }
    ],
    ['resolveProvider', { resolveProvider: () => BOOM() }, {}],
    ['systemPrompt', { systemPrompt: () => BOOM() }, {}]
  ];

  for (const [name, override, options] of throwers) {
    it(`leaves no run un-finished when ${name} throws`, async () => {
      const { deps, rec } = makeDeps(override, options);
      const outcome = await analyzeLead('lead-1', deps);

      expect(outcome.status).toBe('failed');
      if (outcome.status !== 'failed') throw new Error('unreachable');
      // 'internal_error', not 'provider_error': blaming the provider for our
      // own throw sends the next reader of the log to the wrong place.
      expect(outcome.runStatus).toBe('internal_error');
      expect(outcome.reason).toContain('connection terminated');

      // The claim was taken, so a terminal status MUST have been written —
      // otherwise the lead stays locked until the stale sweep, up to a whole
      // maxDuration later.
      expect(rec.claims).toBe(1);
      const terminal = rec.finished.filter((f) => f.patch.status !== 'pending');
      expect(terminal.length).toBeGreaterThanOrEqual(1);
      expect(terminal[terminal.length - 1].patch.status).toBe('internal_error');
    });
  }

  it('does not throw even when finishRun ITSELF throws', async () => {
    // Nothing further can be done at that point; the stale sweep is the
    // backstop. What matters is that analyzeLead still resolves.
    const { deps } = makeDeps({
      loadConversation: async () => BOOM(),
      finishRun: async () => BOOM()
    });

    const outcome = await analyzeLead('lead-1', deps);
    expect(outcome.status).toBe('failed');
  });

  it('still succeeds normally when nothing throws', async () => {
    const { deps, rec } = makeDeps();
    const outcome = await analyzeLead('lead-1', deps);

    expect(outcome.status).toBe('ok');
    expect(rec.finished[0].patch.status).toBe('ok');
  });
});

describe('item 2 — the department flag is checked BEFORE the claim', () => {
  it('returns unavailable with no claim and no spend when the flag is off', async () => {
    const { deps, rec } = makeDeps({}, { settings: { enabled: false } });
    const outcome = await analyzeLead('lead-1', deps);

    expect(outcome.status).toBe('unavailable');
    if (outcome.status !== 'unavailable') throw new Error('unreachable');
    expect(outcome.reason).toContain('not enabled');

    // No row written at all. Claiming first would leave a 'pending' row on
    // every click against a department that never opted in — and the first
    // one would lock the lead against the day somebody does enable it.
    expect(rec.claims).toBe(0);
    expect(rec.finished).toHaveLength(0);
    expect(rec.assessments).toHaveLength(0);
  });

  it('returns unavailable when the department is not in the opt-in list', async () => {
    const { deps, rec } = makeDeps({}, { settings: { enabledDepartmentIds: ['dept-av'] } });
    expect((await analyzeLead('lead-1', deps)).status).toBe('unavailable');
    expect(rec.claims).toBe(0);
  });

  it('returns unavailable for a lead with no department rather than defaulting on', async () => {
    const { deps, rec } = makeDeps({ loadLead: async () => ({ ...LEAD, departmentId: null }) });
    expect((await analyzeLead('lead-1', deps)).status).toBe('unavailable');
    expect(rec.claims).toBe(0);
  });

  it('proceeds when both the master flag and the department opt-in are set', async () => {
    const { deps, rec } = makeDeps();
    expect((await analyzeLead('lead-1', deps)).status).toBe('ok');
    expect(rec.claims).toBe(1);
  });
});

describe('item 3 — a failed run does not destroy a good assessment', () => {
  it('writes a handoff assessment when the lead has NONE', async () => {
    const { deps, rec } = makeDeps({}, { reply: { intent: 'nonsense' }, hasCurrent: false });
    const outcome = await analyzeLead('lead-1', deps);

    expect(outcome.status).toBe('failed');
    expect(rec.assessments).toHaveLength(1);
    expect(rec.assessments[0].handoff_required).toBe(true);
    expect(String(rec.assessments[0].handoff_reason)).toContain('did not complete');
  });

  it('writes NO assessment when a current one already exists', async () => {
    const { deps, rec } = makeDeps({}, { reply: { intent: 'nonsense' }, hasCurrent: true });
    const outcome = await analyzeLead('lead-1', deps);

    expect(outcome.status).toBe('failed');
    // The previous successful extraction survives. Replacing it with an empty
    // handoff shell would take the panel from showing usable data to showing
    // nothing, and the salesperson would reasonably think it had been lost.
    expect(rec.assessments).toHaveLength(0);
    // The failure is still recorded — on the run row, where failures belong.
    expect(rec.finished[0].patch.status).toBe('schema_invalid');
    expect(rec.hasCurrentCalls).toBe(1);
  });

  it('applies the same rule when no provider is configured', async () => {
    const { deps, rec } = makeDeps({ resolveProvider: () => null }, { hasCurrent: true });
    const outcome = await analyzeLead('lead-1', deps);

    expect(outcome.status).toBe('unavailable');
    expect(rec.assessments).toHaveLength(0);
    expect(rec.finished[0].patch.status).toBe('no_key');
  });

  it('a SUCCESSFUL run always writes, replacing whatever was current', async () => {
    const { deps, rec } = makeDeps({}, { hasCurrent: true });
    const outcome = await analyzeLead('lead-1', deps);

    expect(outcome.status).toBe('ok');
    expect(rec.assessments).toHaveLength(1);
    expect(rec.assessments[0].is_current).toBe(true);
    // hasCurrentAssessment is a failure-path concern only.
    expect(rec.hasCurrentCalls).toBe(0);
  });
});

describe('item 4 — change C: reading is visibility, writing is work', () => {
  const scope = (over: Partial<VisibilityScope> = {}): VisibilityScope => ({
    seesOrgWide: false,
    scopedUserIds: ['u-rep', 'u-manager'],
    ...over
  });

  it('lets an org-wide viewer read any lead', () => {
    expect(
      canReadLeadInteractions(scope({ seesOrgWide: true, scopedUserIds: null }), {
        created_by: 'u-stranger',
        assigned_to_id: null
      })
    ).toBe(true);
  });

  it('matches on the creator OR the assignee', () => {
    expect(canReadLeadInteractions(scope(), { created_by: 'u-rep', assigned_to_id: null })).toBe(true);
    expect(canReadLeadInteractions(scope(), { created_by: 'u-stranger', assigned_to_id: 'u-rep' })).toBe(true);
  });

  it('refuses a lead belonging to nobody in scope', () => {
    expect(canReadLeadInteractions(scope(), { created_by: 'u-stranger', assigned_to_id: 'u-other' })).toBe(false);
  });

  it('fails CLOSED on a null id list when not org-wide', () => {
    expect(
      canReadLeadInteractions({ seesOrgWide: false, scopedUserIds: null }, {
        created_by: 'u-rep',
        assigned_to_id: null
      })
    ).toBe(false);
  });

  it('refuses a lead with no owner at all', () => {
    expect(canReadLeadInteractions(scope(), { created_by: null, assigned_to_id: null })).toBe(false);
  });

  it('keeps the two methods on DIFFERENT checks', () => {
    // If somebody "simplifies" the route to one check for both, this fails.
    expect(INTERACTION_ACCESS_PLAN.GET).toBe('resolveVisibilityScope');
    expect(INTERACTION_ACCESS_PLAN.POST).toBe('canWorkLead');
    expect(INTERACTION_ACCESS_PLAN.GET).not.toBe(INTERACTION_ACCESS_PLAN.POST);
  });
});
