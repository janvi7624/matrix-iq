import { describe, it, expect } from 'vitest';
import {
  acceptBandAsPriority,
  bandFor,
  decideHandoff,
  DEFAULT_THRESHOLDS,
  scoreLead,
  type ScoreInput,
  type ScoreRule
} from '../../lib/leadScoring';

// The scoring engine, the #10 low-confidence-spam rule, and the band ->
// leads.priority mapping. Pure functions, table-driven.

/** Scoring rules v1, as designed in Step B section 7. */
const RULES: ScoreRule[] = [
  { key: 'intent_demo', label: 'Demo requested', signal: 'intent', operator: 'equals', comparand: 'demo_request', weight: 20, min_confidence: '0.600' },
  { key: 'intent_price', label: 'Price requested', signal: 'intent', operator: 'equals', comparand: 'price_request', weight: 15, min_confidence: '0.600' },
  { key: 'intent_enquiry', label: 'General enquiry', signal: 'intent', operator: 'equals', comparand: 'enquiry', weight: 5, min_confidence: '0.600' },
  { key: 'intent_spam', label: 'Looks like spam', signal: 'intent', operator: 'equals', comparand: 'spam', weight: -50, min_confidence: '0.600' },
  { key: 'budget_stated', label: 'Budget stated', signal: 'requirements.budget', operator: 'present', weight: 10, min_confidence: '0.600' },
  { key: 'budget_material', label: 'Budget is material', signal: 'requirements.budget', operator: 'gte', comparand: 500000, weight: 15, min_confidence: '0.600' },
  { key: 'timeline_near', label: 'Needed within 30 days', signal: 'requirements.timeline_days', operator: 'lte', comparand: 30, weight: 20, min_confidence: '0.600' },
  { key: 'decision_maker', label: 'Decision maker identified', signal: 'requirements.decision_maker', operator: 'present', weight: 15, min_confidence: '0.600' },
  { key: 'quantity_multi', label: 'Multiple units', signal: 'requirements.quantity', operator: 'gte', comparand: 2, weight: 10, min_confidence: '0.600' },
  { key: 'product_in_catalogue', label: 'Product in catalogue', signal: 'lead.product', operator: 'equals', comparand: true, weight: 10, min_confidence: '0.600' },
  { key: 'location_serviceable', label: 'Serviceable location', signal: 'lead.location', operator: 'equals', comparand: true, weight: 5, min_confidence: '0.600' },
  { key: 'no_contact_method', label: 'No contact method', signal: 'lead.contact', operator: 'equals', comparand: false, weight: -20, min_confidence: '0.600' },
  { key: 'very_vague', label: 'Very vague', signal: 'requirements.open_questions', operator: 'gte', comparand: 3, weight: -5, min_confidence: '0.600' }
];

function input(overrides: Partial<ScoreInput> = {}): ScoreInput {
  return {
    intent: 'enquiry',
    intentConfidence: 0.9,
    requirements: {},
    lead: { hasContact: true, productInCatalogue: false, locationServiceable: false },
    ...overrides
  };
}

const field = (value: unknown, confidence: unknown = 0.9, quote = '') => ({
  value,
  confidence: confidence as never,
  source_quote: quote
});

describe('scoreLead', () => {
  it('scores the full-signal hot lead and explains every point', () => {
    const result = scoreLead(
      RULES,
      input({
        intent: 'price_request',
        requirements: {
          budget: field(1_200_000, 0.9, 'our budget is around 12 lakh'),
          timeline_days: field(30, 0.8),
          decision_maker: field('Hiren Patel', 0.9)
        },
        lead: { hasContact: true, productInCatalogue: true, locationServiceable: true }
      })
    );

    // 15 price + 10 budget stated + 15 budget material + 20 timeline
    // + 15 decision maker + 10 product + 5 location = 90
    expect(result.value).toBe(90);
    expect(result.band).toBe('hot');
    expect(result.reasons.map((r) => r.rule_key)).toContain('budget_material');
    // The quote is what makes a point checkable rather than merely asserted.
    expect(result.reasons.find((r) => r.rule_key === 'budget_stated')?.source_quote).toBe(
      'our budget is around 12 lakh'
    );
  });

  it('gates a rule whose extraction is below the confidence floor', () => {
    const confident = scoreLead(RULES, input({ requirements: { budget: field(1_000_000, 0.9) } }));
    const unsure = scoreLead(RULES, input({ requirements: { budget: field(1_000_000, 0.4) } }));

    expect(confident.value).toBe(5 + 10 + 15);
    // Only the intent remains: both budget rules were gated out.
    expect(unsure.value).toBe(5);
    expect(unsure.gatedRuleKeys).toEqual(['budget_stated', 'budget_material']);
  });

  it("parses min_confidence as a number — '0.600' is not compared lexically", () => {
    // Exactly at the floor must COUNT. If min_confidence stayed a string and
    // met an unparsed confidence, >= would go lexical and this would drift.
    const atFloor = scoreLead(RULES, input({ requirements: { budget: field(100, '0.600') } }));
    expect(atFloor.gatedRuleKeys).toEqual([]);
    expect(atFloor.reasons.map((r) => r.rule_key)).toContain('budget_stated');
  });

  it('does NOT gate a lead-row fact, which has no confidence to read', () => {
    // leads.mobile is populated or it is not; gating it would make a database
    // fact silently stop counting.
    const result = scoreLead(RULES, input({ intent: 'enquiry', lead: { hasContact: false } }));
    expect(result.value).toBe(5 - 20);
    expect(result.reasons.map((r) => r.rule_key)).toContain('no_contact_method');
    expect(result.gatedRuleKeys).toEqual([]);
  });

  it('forces unqualified for CONFIDENT spam regardless of arithmetic', () => {
    const result = scoreLead(
      RULES,
      input({
        intent: 'spam',
        intentConfidence: 0.95,
        requirements: { budget: field(5_000_000, 0.9), decision_maker: field('x', 0.9) },
        lead: { hasContact: true, productInCatalogue: true, locationServiceable: true }
      })
    );

    // An SEO blast with a stated budget must not score its way to warm.
    expect(result.spamForced).toBe(true);
    expect(result.band).toBe('unqualified');
  });

  it('skips inactive rules', () => {
    const rules = RULES.map((r) => (r.key === 'intent_enquiry' ? { ...r, status: 'inactive' } : r));
    expect(scoreLead(rules, input()).value).toBe(0);
  });

  it('survives a malformed regex in a config row instead of failing the score', () => {
    const rules: ScoreRule[] = [
      { key: 'bad_regex', label: 'Bad', signal: 'requirements.note', operator: 'matches', comparand: '([', weight: 50, min_confidence: 0 },
      ...RULES
    ];
    const result = scoreLead(rules, input({ requirements: { note: field('anything', 0.9) } }));
    expect(result.reasons.map((r) => r.rule_key)).not.toContain('bad_regex');
    expect(result.value).toBe(5);
  });

  it('exposes NO message count for a rule to read', () => {
    // The enforcement for "volume must never raise a score" is that
    // ScoreInput has nowhere to put it. A rule naming such a signal resolves
    // to undefined and contributes nothing.
    const keys = Object.keys(input());
    expect(keys).toEqual(['intent', 'intentConfidence', 'requirements', 'lead']);
    expect(Object.keys(input().lead)).not.toContain('messageCount');

    const volumeRule: ScoreRule[] = [
      { key: 'volume', label: 'Lots of messages', signal: 'messageCount', operator: 'gte', comparand: 2, weight: 99, min_confidence: 0 }
    ];
    expect(scoreLead(volumeRule, input()).value).toBe(0);
  });
});

describe('bandFor', () => {
  it('uses the documented thresholds, inclusive at each floor', () => {
    expect(bandFor(60)).toBe('hot');
    expect(bandFor(59)).toBe('warm');
    expect(bandFor(35)).toBe('warm');
    expect(bandFor(34)).toBe('cold');
    expect(bandFor(10)).toBe('cold');
    expect(bandFor(9)).toBe('unqualified');
    expect(bandFor(-15)).toBe('unqualified');
  });

  it('is configurable', () => {
    expect(bandFor(50, { hot: 40, warm: 20, cold: 5 })).toBe('hot');
    expect(DEFAULT_THRESHOLDS).toEqual({ hot: 60, warm: 35, cold: 10 });
  });
});

describe('#10 — low-confidence spam must fail CLOSED', () => {
  it('does not force the band, but does force a handoff that names it', () => {
    // The fixture: an SEO blast the model only half-believes is spam.
    const score = scoreLead(
      RULES,
      input({ intent: 'spam', intentConfidence: 0.35, lead: { hasContact: true } })
    );

    // The -50 was gated, so the band is computed normally — NOT binned on a
    // guess, which would throw away a real enquiry.
    expect(score.gatedRuleKeys).toContain('intent_spam');
    expect(score.spamForced).toBe(false);
    expect(score.band).toBe('unqualified'); // 0 points, by arithmetic

    const handoff = decideHandoff({
      intent: 'spam',
      intentConfidence: 0.35,
      spamConfidenceFloor: '0.600',
      citations: ['k1']
    });

    // ...but a human is told, which is the half that was missing. Without
    // this the fail-open is quiet: the -50 stops applying and nobody ever
    // learns the model suspected spam.
    expect(handoff.required).toBe(true);
    expect(handoff.reason).toContain('spam');
    expect(handoff.reason).toContain('below the confidence floor');
  });

  it('a lead that scores well but reads as unconfident spam still hands off', () => {
    const handoff = decideHandoff({
      intent: 'spam',
      intentConfidence: 0.59,
      spamConfidenceFloor: 0.6,
      citations: ['k1'],
      openQuestions: 0
    });
    expect(handoff.required).toBe(true);
  });

  it('CONFIDENT spam needs no special handoff — the band already binned it', () => {
    const handoff = decideHandoff({
      intent: 'spam',
      intentConfidence: 0.95,
      spamConfidenceFloor: 0.6,
      citations: ['k1']
    });
    expect(handoff.required).toBe(false);
  });
});

describe('decideHandoff defaults', () => {
  it('requires a handoff when the reply cites no approved knowledge', () => {
    const handoff = decideHandoff({ intent: 'enquiry', intentConfidence: 0.9, citations: [] });
    expect(handoff.required).toBe(true);
    expect(handoff.reason).toContain('cites no approved knowledge');
  });

  it('requires a handoff when too much was left undetermined', () => {
    const handoff = decideHandoff({ intent: 'enquiry', intentConfidence: 0.9, citations: ['k1'], openQuestions: 3 });
    expect(handoff.required).toBe(true);
  });

  it('requires a handoff when the run failed', () => {
    const handoff = decideHandoff({ intent: '', citations: [], runFailed: true });
    expect(handoff.required).toBe(true);
    expect(handoff.reason).toContain('did not complete');
  });

  it('clears only when everything checks out', () => {
    const handoff = decideHandoff({ intent: 'enquiry', intentConfidence: 0.9, citations: ['k1'], openQuestions: 1 });
    expect(handoff.required).toBe(false);
    expect(handoff.reason).toBe('');
  });
});

describe('acceptBandAsPriority', () => {
  it("maps cold -> cool, because the column has never heard of 'cold'", () => {
    expect(acceptBandAsPriority('cold').priority).toBe('cool');
  });

  it('passes hot and warm through unchanged', () => {
    expect(acceptBandAsPriority('hot').priority).toBe('hot');
    expect(acceptBandAsPriority('warm').priority).toBe('warm');
  });

  it('writes NOTHING for unqualified, and suggests a call outcome instead', () => {
    const outcome = acceptBandAsPriority('unqualified');
    // Clearing priority would destroy whatever a human had decided, and
    // there is no column value meaning 'unqualified'.
    expect(outcome.priority).toBeNull();
    expect(outcome.suggestCallOutcome).toBe('not_suitable');
    expect(outcome.note).toContain('left unchanged');
  });

  it('never returns a value the column does not accept', () => {
    const allowed = new Set(['hot', 'warm', 'cool', '', null]);
    for (const band of ['hot', 'warm', 'cold', 'unqualified'] as const) {
      expect(allowed.has(acceptBandAsPriority(band).priority)).toBe(true);
    }
  });
});
