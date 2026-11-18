import { toNumber, type NumericLike } from './ai/cost';

// The explainable scoring engine.
//
// Pure: rules + extracted fields in, score + band + reasons out. No DB, no
// I/O, no clock. That is partly because this suite has no database harness,
// but mostly because a score a salesperson cannot interrogate is a score
// they will ignore — so every contribution has to be reconstructible from
// its inputs, and that is only true if the inputs are all there is.
//
// The AI never sets the band. It extracts fields; these rules turn fields
// into points. That separation is what makes the band arguable with instead
// of merely asserted.

export type ScoreBand = 'hot' | 'warm' | 'cold' | 'unqualified';
export type LeadIntent = 'enquiry' | 'price_request' | 'demo_request' | 'support' | 'spam' | '';

export type RuleOperator = 'present' | 'absent' | 'gte' | 'lte' | 'equals' | 'in' | 'matches';

export interface ScoreRule {
  key: string;
  label: string;
  /** e.g. 'requirements.budget', 'intent', 'lead.contact'. */
  signal: string;
  operator: RuleOperator;
  comparand?: unknown;
  weight: number;
  /** DECIMAL from Postgres — arrives as a string like '0.600'. */
  min_confidence: NumericLike;
  status?: string;
  /**
   * NULL means every department. Carried so an editor can tell a
   * company-wide rule from a department override that shares its key — the
   * scoring engine itself never reads it, because listScoreRules has already
   * selected the rules that apply.
   */
  department_id?: string | null;
}

/** One AI-extracted field: the value, how sure, and the words it came from. */
export interface ExtractedField {
  value: unknown;
  confidence?: NumericLike;
  source_quote?: string;
}

export interface ScoreInput {
  intent: LeadIntent;
  /** DECIMAL — may be a string. */
  intentConfidence?: NumericLike;
  /** Keyed WITHOUT the 'requirements.' prefix: 'budget', 'timeline', … */
  requirements: Record<string, ExtractedField | undefined>;
  /** Facts read from the leads row, not from the model. No confidence. */
  lead: {
    hasContact: boolean;
    productInCatalogue?: boolean;
    locationServiceable?: boolean;
  };
}

export interface ScoreReason {
  rule_key: string;
  label: string;
  points: number;
  matched_value: string;
  source_quote: string;
}

export interface ScoreThresholds {
  hot: number;
  warm: number;
  cold: number;
}

export const DEFAULT_THRESHOLDS: ScoreThresholds = { hot: 60, warm: 35, cold: 10 };

export interface ScoreResult {
  value: number;
  band: ScoreBand;
  reasons: ScoreReason[];
  /** Rules that matched but were gated out by the confidence floor. */
  gatedRuleKeys: string[];
  /** True when intent_spam matched above its floor and forced the band. */
  spamForced: boolean;
}

/**
 * Signals that read the leads ROW rather than an AI extraction.
 *
 * These are not gated by min_confidence, because there is no confidence to
 * read: `leads.mobile` is either populated or it is not. Getting this wrong
 * in either direction matters — gating them would make a database fact
 * silently stop counting, and NOT gating an AI field would let a guess
 * become a score.
 */
const LEAD_FACT_SIGNALS = new Set(['lead.contact', 'lead.product', 'lead.location']);

function requirementKey(signal: string): string {
  return signal.startsWith('requirements.') ? signal.slice('requirements.'.length) : signal;
}

function describe(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function compare(operator: RuleOperator, value: unknown, comparand: unknown): boolean {
  const present = value !== null && value !== undefined && value !== '';
  switch (operator) {
    case 'present':
      return present;
    case 'absent':
      return !present;
    case 'gte':
      return present && toNumber(value as NumericLike) >= toNumber(comparand as NumericLike);
    case 'lte':
      return present && toNumber(value as NumericLike) <= toNumber(comparand as NumericLike);
    case 'equals':
      return present && describe(value) === describe(comparand);
    case 'in':
      return present && Array.isArray(comparand) && comparand.map(describe).includes(describe(value));
    case 'matches':
      if (!present || typeof comparand !== 'string') return false;
      try {
        return new RegExp(comparand, 'i').test(describe(value));
      } catch {
        // A bad pattern in a config row must not take the whole score down.
        return false;
      }
    default:
      return false;
  }
}

/**
 * Resolve a signal to its value, its confidence, and its quote.
 *
 * Returns confidence `null` for lead facts, which the caller reads as
 * "not subject to the floor".
 */
function resolveSignal(
  signal: string,
  input: ScoreInput
): { value: unknown; confidence: number | null; quote: string } {
  if (signal === 'intent') {
    return { value: input.intent, confidence: toNumber(input.intentConfidence), quote: '' };
  }
  if (signal === 'lead.contact') {
    return { value: input.lead.hasContact, confidence: null, quote: '' };
  }
  if (signal === 'lead.product') {
    return { value: Boolean(input.lead.productInCatalogue), confidence: null, quote: '' };
  }
  if (signal === 'lead.location') {
    return { value: Boolean(input.lead.locationServiceable), confidence: null, quote: '' };
  }

  const field = input.requirements[requirementKey(signal)];
  if (!field) return { value: undefined, confidence: 0, quote: '' };
  return {
    value: field.value,
    confidence: toNumber(field.confidence),
    quote: typeof field.source_quote === 'string' ? field.source_quote : ''
  };
}

export function bandFor(value: number, thresholds: ScoreThresholds = DEFAULT_THRESHOLDS): ScoreBand {
  if (value >= thresholds.hot) return 'hot';
  if (value >= thresholds.warm) return 'warm';
  if (value >= thresholds.cold) return 'cold';
  return 'unqualified';
}

/**
 * Score one lead.
 *
 * NOTE ON WHAT IS ABSENT: there is no volume signal, and no rule may derive
 * from one. Somebody sending five messages because they are confused is not
 * a hotter lead than somebody who stated a budget once. ScoreInput offers no
 * message count to read, which is the enforcement — see the test that asserts
 * no rule can reach one.
 */
export function scoreLead(
  rules: ScoreRule[],
  input: ScoreInput,
  thresholds: ScoreThresholds = DEFAULT_THRESHOLDS
): ScoreResult {
  const reasons: ScoreReason[] = [];
  const gatedRuleKeys: string[] = [];
  let value = 0;
  let spamForced = false;

  for (const rule of rules) {
    if (rule.status && rule.status !== 'active') continue;

    const { value: signalValue, confidence, quote } = resolveSignal(rule.signal, input);
    if (!compare(rule.operator, signalValue, rule.comparand)) continue;

    // The confidence floor applies to AI extractions only. Parsing is not
    // optional: min_confidence arrives from Postgres as a string, and
    // '0.600' >= 0.6 is true only because comparing a string with a number
    // coerces — put two unparsed values either side of >= and it goes
    // lexical.
    const floor = toNumber(rule.min_confidence);
    const gated = !LEAD_FACT_SIGNALS.has(rule.signal) && confidence !== null && confidence < floor;
    if (gated) {
      gatedRuleKeys.push(rule.key);
      continue;
    }

    value += rule.weight;
    reasons.push({
      rule_key: rule.key,
      label: rule.label,
      points: rule.weight,
      matched_value: describe(signalValue),
      source_quote: quote
    });

    if (rule.signal === 'intent' && describe(signalValue) === 'spam') {
      spamForced = true;
    }
  }

  // Spam that the model was SURE about is binned regardless of arithmetic —
  // an SEO blast with a stated budget must not score its way to warm.
  const band = spamForced ? 'unqualified' : bandFor(value, thresholds);
  return { value, band, reasons, gatedRuleKeys, spamForced };
}

// ---------------------------------------------------------------------------
// Handoff
// ---------------------------------------------------------------------------

export interface HandoffInput {
  intent: LeadIntent;
  intentConfidence?: NumericLike;
  /** The floor spam is judged against — the intent rule's own. */
  spamConfidenceFloor?: NumericLike;
  /** knowledge_entries ids the reply cited. */
  citations: string[];
  /** Fields the model said it could not determine. */
  openQuestions?: number;
  /** Provider-level failure, if any. */
  runFailed?: boolean;
}

export interface HandoffDecision {
  required: boolean;
  reason: string;
}

/**
 * Whether a human must look at this before anything else happens.
 *
 * Defaults to REQUIRED. Every path that clears it has to do so explicitly,
 * so a half-populated assessment reads as "needs a human" rather than as
 * "cleared" — the same reasoning as the column's DEFAULT TRUE.
 *
 * THE #10 CASE. An intent of 'spam' BELOW the confidence floor does not force
 * the band (scoreLead gates the rule, so the arithmetic proceeds normally),
 * but it does force a handoff. Without this the fail-open is nasty and quiet:
 * an unconfident spam classification would stop contributing its -50, the
 * lead would score like any other, and nobody would ever learn the model had
 * suspected spam. Binning a real enquiry on a low-confidence guess is the
 * opposite error and just as bad, so the resolution is neither "trust it" nor
 * "ignore it" — it is "say so, and let a person decide".
 */
export function decideHandoff(input: HandoffInput): HandoffDecision {
  if (input.runFailed) {
    return { required: true, reason: 'The analysis did not complete, so nothing here has been checked.' };
  }

  const intentConfidence = toNumber(input.intentConfidence);
  const spamFloor = toNumber(input.spamConfidenceFloor ?? 0.6);

  if (input.intent === 'spam' && intentConfidence < spamFloor) {
    return {
      required: true,
      reason:
        `Intent was classified as spam but below the confidence floor ` +
        `(${intentConfidence} < ${spamFloor}), so it was not auto-dismissed. ` +
        `Someone should confirm whether this is a real enquiry.`
    };
  }

  if (!input.citations.length) {
    return {
      required: true,
      reason: 'The draft reply cites no approved knowledge, so none of it can be verified.'
    };
  }

  if ((input.openQuestions ?? 0) >= 3) {
    return {
      required: true,
      reason: 'Too much was left undetermined to act on without asking the customer.'
    };
  }

  return { required: false, reason: '' };
}

// ---------------------------------------------------------------------------
// Accepting a band onto the lead
// ---------------------------------------------------------------------------

/** leads.priority's vocabulary — note 'cool', where the AI says 'cold'. */
export type LeadPriorityValue = 'hot' | 'warm' | 'cool' | '';

export interface AcceptBandOutcome {
  /** The value to write, or null to leave leads.priority untouched. */
  priority: LeadPriorityValue | null;
  /** A call_outcome to suggest instead. Never written automatically. */
  suggestCallOutcome: string;
  note: string;
}

/**
 * Map an AI band onto the human-owned leads.priority.
 *
 * In ONE place, deliberately. The two vocabularies do not match — the AI has
 * four bands including 'unqualified', the column has three values and spells
 * cold as 'cool' — and pretending otherwise at each call site is how one of
 * them ends up writing 'cold' into a column that has never heard of it.
 *
 * 'unqualified' writes NOTHING. There is no column value for it, and
 * inventing one by clearing priority would destroy whatever a human had
 * previously decided. It suggests a call_outcome instead, which is the field
 * that actually expresses "not worth pursuing" — and only suggests it,
 * because disqualifying a lead is a person's call.
 */
export function acceptBandAsPriority(band: ScoreBand): AcceptBandOutcome {
  switch (band) {
    case 'hot':
      return { priority: 'hot', suggestCallOutcome: '', note: '' };
    case 'warm':
      return { priority: 'warm', suggestCallOutcome: '', note: '' };
    case 'cold':
      return {
        priority: 'cool',
        suggestCallOutcome: '',
        note: "AI band 'cold' maps to priority 'cool'."
      };
    case 'unqualified':
    default:
      return {
        priority: null,
        suggestCallOutcome: 'not_suitable',
        note: "Priority left unchanged: 'unqualified' has no equivalent on the lead. Consider recording a call outcome instead."
      };
  }
}
