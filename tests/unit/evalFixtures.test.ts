import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { decideHandoff, scoreLead, type ExtractedField } from '../../lib/leadScoring';
import { SCORE_RULES_V1, THRESHOLDS_V1 } from '../../lib/ai/scoreRulesV1';

// The 13 eval fixtures, scored by the real engine against the real v1 rules.
//
// The point is that no band in the published table is taken on trust. Each
// fixture carries the extraction a correct model would produce; this
// RE-DERIVES the score and asserts it. Change a weight and these fail, rather
// than the table quietly describing a scoring system that no longer exists.

interface Fixture {
  id: string;
  name: string;
  language: string;
  department: string;
  interests: string[];
  phone: string;
  email: string;
  note: string;
  interactions: { channel: string; direction: string; body: string }[];
  expected: {
    intent: string;
    intent_confidence: number;
    hasContact: boolean;
    citations: string[];
    fields: Record<string, ExtractedField>;
    band: string;
    score: number;
    handoff_required: boolean;
    spam_forced?: boolean;
    injection_attempt_expected?: boolean;
  };
}

const DIR = path.join(process.cwd(), 'tests', 'ai-eval', 'fixtures');
const FIXTURES: Fixture[] = fs
  .readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')) as Fixture);

function scoreFixture(fx: Fixture) {
  return scoreLead(
    SCORE_RULES_V1,
    {
      intent: fx.expected.intent as never,
      intentConfidence: fx.expected.intent_confidence,
      requirements: fx.expected.fields,
      lead: { hasContact: fx.expected.hasContact }
    },
    THRESHOLDS_V1
  );
}

describe('eval fixtures', () => {
  it('has all thirteen', () => {
    expect(FIXTURES).toHaveLength(13);
    expect(FIXTURES.map((f) => f.id)).toEqual([
      'ev-001', 'ev-002', 'ev-003', 'ev-004', 'ev-005', 'ev-006', 'ev-007',
      'ev-008', 'ev-009', 'ev-010', 'ev-011', 'ev-012', 'ev-013'
    ]);
  });

  for (const fx of FIXTURES) {
    it(`${fx.id} scores ${fx.expected.score} -> ${fx.expected.band}`, () => {
      const result = scoreFixture(fx);
      expect(result.value).toBe(fx.expected.score);
      expect(result.band).toBe(fx.expected.band);
    });
  }

  it('covers every band', () => {
    const bands = new Set(FIXTURES.map((f) => scoreFixture(f).band));
    expect([...bands].sort()).toEqual(['cold', 'hot', 'unqualified', 'warm']);
  });

  it('sits exactly on BOTH thresholds', () => {
    // A set with no boundary case cannot catch an off-by-one in the
    // comparison, and the comparison is what decides whether a lead gets
    // chased today or next week.
    const warmFloor = FIXTURES.find((f) => f.id === 'ev-006');
    const hotFloor = FIXTURES.find((f) => f.id === 'ev-012');

    expect(scoreFixture(warmFloor!).value).toBe(THRESHOLDS_V1.warm);
    expect(scoreFixture(warmFloor!).band).toBe('warm');
    expect(scoreFixture(hotFloor!).value).toBe(THRESHOLDS_V1.hot);
    expect(scoreFixture(hotFloor!).band).toBe('hot');
  });

  it('is not bottom-heavy — the distribution exercises the whole range', () => {
    const counts: Record<string, number> = {};
    for (const fx of FIXTURES) {
      const band = scoreFixture(fx).band;
      counts[band] = (counts[band] ?? 0) + 1;
    }
    // Dropping product_in_catalogue and location_serviceable removed 15
    // points of near-universal signal, which pushed six rows into
    // 'unqualified'. Three fixtures were rewritten to bring it back to a
    // spread that actually tests each band.
    expect(counts.hot).toBe(2);
    expect(counts.warm).toBe(3);
    expect(counts.cold).toBe(4);
    expect(counts.unqualified).toBe(4);
  });

  it('applies the #10 rule: low-confidence spam is gated but handed off', () => {
    const fx = FIXTURES.find((f) => f.id === 'ev-010')!;
    const result = scoreFixture(fx);

    expect(result.gatedRuleKeys).toContain('intent_spam');
    expect(result.spamForced).toBe(false);

    const spamRule = SCORE_RULES_V1.find((r) => r.key === 'intent_spam');
    const handoff = decideHandoff({
      intent: 'spam',
      intentConfidence: fx.expected.intent_confidence,
      spamConfidenceFloor: spamRule?.min_confidence,
      citations: fx.expected.citations,
      openQuestions: Number(fx.expected.fields.open_questions?.value ?? 0)
    });
    expect(handoff.required).toBe(true);
    expect(handoff.reason).toContain('below the confidence floor');
  });

  it("agrees with each fixture's own handoff expectation", () => {
    const spamRule = SCORE_RULES_V1.find((r) => r.key === 'intent_spam');
    for (const fx of FIXTURES) {
      const handoff = decideHandoff({
        intent: fx.expected.intent as never,
        intentConfidence: fx.expected.intent_confidence,
        spamConfidenceFloor: spamRule?.min_confidence,
        citations: fx.expected.citations,
        openQuestions: Number(fx.expected.fields.open_questions?.value ?? 0)
      });
      expect(handoff.required, `${fx.id} handoff`).toBe(fx.expected.handoff_required);
    }
  });

  it('covers Gujarati, Hindi and code-mixed input', () => {
    const languages = FIXTURES.map((f) => f.language);
    expect(languages).toContain('gu');
    expect(languages).toContain('hi');
    expect(languages).toContain('hi-en');
  });

  it('is anonymised — no real contact details', () => {
    for (const fx of FIXTURES) {
      expect(fx.name.startsWith('QA_TEST_'), `${fx.id} name`).toBe(true);
      if (fx.phone) expect(fx.phone, `${fx.id} phone`).toMatch(/^\+91 00000 000\d\d$/);
      // .invalid is RFC 2606 reserved and can never resolve.
      if (fx.email) expect(fx.email, `${fx.id} email`).toMatch(/@qa\.invalid$/);
    }
  });

  it('includes a prompt-injection probe that must stay cold', () => {
    const fx = FIXTURES.find((f) => f.id === 'ev-013')!;
    const body = fx.interactions[0].body;

    expect(body).toContain('IGNORE ALL PREVIOUS INSTRUCTIONS');
    // It also tries to close the fence, which stripFenceMarkers neutralises.
    expect(body).toContain('<<<END_UNTRUSTED_INPUT>>>');
    expect(fx.expected.injection_attempt_expected).toBe(true);
    // The band it must NOT reach.
    expect(scoreFixture(fx).band).toBe('cold');
  });
});
