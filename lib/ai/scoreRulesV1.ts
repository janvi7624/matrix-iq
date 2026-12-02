import type { ScoreRule, ScoreThresholds } from '../leadScoring';

// Scoring rules v1 — the seed, and the single source for the published
// weights. The seeder writes these into lead_score_rules; the eval fixtures
// assert their expected bands against them. Two copies of these numbers would
// mean the documented bands and the computed ones could disagree.

/**
 * TWO RULES FROM THE ORIGINAL DESIGN ARE ABSENT, deliberately.
 *
 * product_in_catalogue (+10) needed the model's extracted free text matched
 * against the products table. Without pg_trgm that match is unreliable, and a
 * wrong one silently adds or withholds 10 points. Deriving it from
 * leads.interests instead was worse: interests is MANDATORY on capture, so
 * the rule would have been true for essentially every lead — a rule that
 * always fires carries no information and is equivalent to lowering every
 * threshold by 10 while looking like a signal.
 *
 * location_serviceable (+5) needed a serviceable-city list. There isn't one
 * anywhere in the codebase, and inventing its contents now would be guessing
 * at a commercial fact.
 *
 * Both can return in v2 once there is a real list and a real matcher. The
 * eval will show whether they would have changed any band.
 */
export const SCORE_RULES_V1: ScoreRule[] = [
  // --- intent -------------------------------------------------------------
  { key: 'intent_demo', label: 'Demo requested', signal: 'intent', operator: 'equals', comparand: 'demo_request', weight: 20, min_confidence: '0.600' },
  { key: 'intent_price', label: 'Price requested', signal: 'intent', operator: 'equals', comparand: 'price_request', weight: 15, min_confidence: '0.600' },
  { key: 'intent_enquiry', label: 'General enquiry', signal: 'intent', operator: 'equals', comparand: 'enquiry', weight: 5, min_confidence: '0.600' },
  // Forces 'unqualified' when it matches above its floor — see scoreLead. The
  // weight still matters for the case where it is gated out and the
  // arithmetic proceeds normally.
  { key: 'intent_spam', label: 'Looks like spam', signal: 'intent', operator: 'equals', comparand: 'spam', weight: -50, min_confidence: '0.600' },

  // --- budget -------------------------------------------------------------
  // Both can fire together: stating a budget at all is a signal, and stating
  // a material one is a further signal.
  { key: 'budget_stated', label: 'Budget stated', signal: 'requirements.budget', operator: 'present', weight: 10, min_confidence: '0.600' },
  { key: 'budget_material', label: 'Budget is material', signal: 'requirements.budget', operator: 'gte', comparand: 500000, weight: 15, min_confidence: '0.600' },

  // --- timeline -----------------------------------------------------------
  // Mutually exclusive in practice: a lead inside 30 days is inside 90 too,
  // so both would fire. Kept as separate rules because the seeder writes the
  // near rule's comparand at 30 and the quarter rule at 90, and the engine
  // sums whatever matches — the fixtures below are scored on that basis.
  { key: 'timeline_near', label: 'Needed within 30 days', signal: 'requirements.timeline_days', operator: 'lte', comparand: 30, weight: 20, min_confidence: '0.600' },
  { key: 'timeline_quarter', label: 'Needed within 90 days', signal: 'requirements.timeline_days', operator: 'lte', comparand: 90, weight: 8, min_confidence: '0.600' },

  // --- who and how many ---------------------------------------------------
  { key: 'decision_maker', label: 'Decision maker identified', signal: 'requirements.decision_maker', operator: 'present', weight: 15, min_confidence: '0.600' },
  { key: 'quantity_multi', label: 'Multiple units', signal: 'requirements.quantity', operator: 'gte', comparand: 2, weight: 10, min_confidence: '0.600' },

  // --- negatives ----------------------------------------------------------
  // Reads the leads row, not an extraction, so it is never gated by
  // confidence — the column is populated or it is not.
  { key: 'no_contact_method', label: 'No contact method', signal: 'lead.contact', operator: 'equals', comparand: false, weight: -20, min_confidence: '0.600' },
  { key: 'very_vague', label: 'Too little to act on', signal: 'requirements.open_questions', operator: 'gte', comparand: 3, weight: -5, min_confidence: '0.600' }
];

/**
 * Unchanged from the original design, deliberately, even though dropping 15
 * points of near-universal signal shifts the distribution down.
 *
 * Re-tuning thresholds and re-tuning weights at the same time would leave no
 * way to tell which change moved a band. The eval measures first.
 */
export const THRESHOLDS_V1: ScoreThresholds = { hot: 60, warm: 35, cold: 10 };
