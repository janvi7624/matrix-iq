// AI Client Acquisition — prompts, sanitizers, evidence grounding and the
// deterministic score. Pure: no database, no provider. Unit-tested.
//
// THE RULE THIS FILE EXISTS TO ENFORCE: nothing the model says about a
// company is shown as a finding unless it is backed by a quote that really
// occurs in the text we gave it. A claim whose quote cannot be found is
// dropped, and the drop is counted so the UI can say so. The model's general
// industry knowledge is kept separate and labelled as such, never mixed with
// facts about the prospect.

import { bandFor, type ScoreBand } from '../leadScoring';

export const ACQ_PROMPT_VERSION = 'acq-mvp-1';

export interface ProspectFacts {
  companyName: string;
  website: string;
  industry: string;
  city: string;
  country: string;
  companySize: string;
  notes: string;
  /** Existing-client block from Client Master (lib/acquisition/clientMaster.ts clientContextText); '' for new companies. */
  relationship?: string;
}

export interface CatalogueProduct {
  id: string;
  name: string;
  category: string;
  description: string;
}

/** The exact text the model sees about the prospect. Evidence must quote from it. */
export function prospectSourceText(p: ProspectFacts): string {
  return [
    `Company: ${p.companyName}`,
    p.website && `Website: ${p.website}`,
    p.industry && `Industry: ${p.industry}`,
    (p.city || p.country) && `Location: ${[p.city, p.country].filter(Boolean).join(', ')}`,
    p.companySize && `Company size (employees): ${p.companySize}`,
    p.notes && `Notes from our team: ${p.notes}`,
    p.relationship && p.relationship
  ]
    .filter(Boolean)
    .join('\n');
}

export function productSourceText(p: CatalogueProduct): string {
  return [`Product: ${p.name}`, p.category && `Category: ${p.category}`, p.description && `Description: ${p.description}`].filter(Boolean).join('\n');
}

function norm(s: string): string {
  return (s || '').toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
}

/** A quote is grounded when, normalised, it occurs in one of the sources and is long enough to mean something. */
export function isGrounded(quote: unknown, sources: string[]): boolean {
  if (typeof quote !== 'string') return false;
  const q = norm(quote);
  if (q.length < 3 || q.length > 400) return false;
  return sources.some((s) => norm(s).includes(q));
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const arr = (v: unknown) => (Array.isArray(v) ? v : []);

// ---------------- Research ----------------

export interface ResearchFinding {
  finding: string;
  evidence: string;
}

export interface ResearchResult {
  summary: string;
  findings: ResearchFinding[];
  unknowns: string[];
  generalContext: string;
  droppedUngrounded: number;
}

export const RESEARCH_SYSTEM = [
  'You are a B2B research assistant for Nanta Tech, a company that sells technology products and solutions.',
  'You will receive ONLY what our team has recorded about one prospect company. You have no web access.',
  'Rules:',
  '- State facts about the prospect ONLY when they are supported by the provided text. Every finding must include an "evidence" string copied EXACTLY (verbatim) from the provided text.',
  '- Never invent people, figures, projects, customers, revenue or news about the company.',
  '- List important things we do not know in "unknowns".',
  '- "general_context" may contain general, non-company-specific industry considerations; it must not make claims about this company.',
  'Reply with JSON only: {"summary": string (<= 600 chars, only from the provided text), "findings": [{"finding": string, "evidence": string}], "unknowns": [string], "general_context": string}'
].join('\n');

export function sanitizeResearch(source: string) {
  return (raw: unknown): ResearchResult | null => {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    const summary = str(r.summary, 800);
    if (!summary) return null;
    let dropped = 0;
    const findings: ResearchFinding[] = [];
    for (const f of arr(r.findings).slice(0, 12)) {
      const finding = str((f as Record<string, unknown>)?.finding, 300);
      const evidence = str((f as Record<string, unknown>)?.evidence, 400);
      if (finding && isGrounded(evidence, [source])) findings.push({ finding, evidence });
      else dropped += 1;
    }
    return {
      summary,
      findings,
      unknowns: arr(r.unknowns).map((u) => str(u, 200)).filter(Boolean).slice(0, 10),
      generalContext: str(r.general_context, 800),
      droppedUngrounded: dropped
    };
  };
}

// ---------------- Qualification score ----------------

export const SCORE_CRITERIA = ['industry_fit', 'size_fit', 'stated_need', 'location_fit'] as const;
export type ScoreCriterion = (typeof SCORE_CRITERIA)[number];

/** Points per criterion at the top rating (3). Completeness is computed by us, not the model. */
export const SCORE_WEIGHTS: Record<ScoreCriterion | 'completeness', number> = {
  industry_fit: 30,
  size_fit: 15,
  stated_need: 35,
  location_fit: 10,
  completeness: 10
};

export interface CriterionRating {
  criterion: ScoreCriterion;
  rating: 0 | 1 | 2 | 3;
  reasoning: string;
  evidence: string;
}

export interface ScoreResult {
  criteria: CriterionRating[];
  completeness: number; // 0..1, from the fields present
  value: number; // 0..100
  band: ScoreBand;
  qualified: boolean;
  droppedUngrounded: number;
}

export function scoreSystemPrompt(products: CatalogueProduct[]): string {
  return [
    'You qualify B2B prospects for Nanta Tech. Our active product lines are listed in the PRODUCTS block.',
    'Rate each criterion 0-3 using ONLY the PROSPECT and RESEARCH text: industry_fit (does their industry use products like ours), size_fit (can they plausibly buy), stated_need (is a relevant need actually stated), location_fit (is the location stated and serviceable for an Indian technology vendor).',
    'For every rating above 0, "evidence" must be copied EXACTLY from the PROSPECT or RESEARCH text. If nothing supports a criterion, rate it 0 with an empty evidence string. Never guess.',
    `Product lines: ${products.map((p) => p.category || p.name).filter((v, i, a) => v && a.indexOf(v) === i).slice(0, 25).join('; ') || '(none listed)'}`,
    'Reply with JSON only: {"criteria": [{"criterion": "industry_fit"|"size_fit"|"stated_need"|"location_fit", "rating": 0|1|2|3, "reasoning": string, "evidence": string}]}'
  ].join('\n');
}

export function completenessOf(p: ProspectFacts): number {
  const fields = [p.website, p.industry, p.city || p.country, p.companySize, p.notes];
  return fields.filter((f) => (f || '').trim() !== '').length / fields.length;
}

/** Deterministic: the model supplies ratings, the weights and the band are ours. */
export function computeScore(criteria: CriterionRating[], completeness: number): { value: number; band: ScoreBand; qualified: boolean } {
  let value = Math.round(SCORE_WEIGHTS.completeness * Math.max(0, Math.min(1, completeness)));
  for (const c of criteria) value += Math.round((SCORE_WEIGHTS[c.criterion] * c.rating) / 3);
  value = Math.max(0, Math.min(100, value));
  const band = bandFor(value);
  return { value, band, qualified: band === 'hot' || band === 'warm' };
}

export function sanitizeScore(sources: string[], facts: ProspectFacts) {
  return (raw: unknown): ScoreResult | null => {
    if (!raw || typeof raw !== 'object') return null;
    const list = arr((raw as Record<string, unknown>).criteria);
    let dropped = 0;
    const byCriterion = new Map<ScoreCriterion, CriterionRating>();
    for (const item of list) {
      const o = (item || {}) as Record<string, unknown>;
      const criterion = o.criterion as ScoreCriterion;
      if (!SCORE_CRITERIA.includes(criterion) || byCriterion.has(criterion)) continue;
      let rating = Number(o.rating);
      if (!Number.isInteger(rating) || rating < 0 || rating > 3) rating = 0;
      const evidence = str(o.evidence, 400);
      if (rating > 0 && !isGrounded(evidence, sources)) {
        // An unsupported positive rating counts as no evidence.
        dropped += 1;
        rating = 0;
      }
      byCriterion.set(criterion, { criterion, rating: rating as 0 | 1 | 2 | 3, reasoning: str(o.reasoning, 400), evidence: rating > 0 ? evidence : '' });
    }
    if (byCriterion.size === 0) return null;
    const criteria = SCORE_CRITERIA.map((c) => byCriterion.get(c) ?? { criterion: c, rating: 0 as const, reasoning: 'Not assessed.', evidence: '' });
    const completeness = completenessOf(facts);
    return { criteria, completeness, ...computeScore(criteria, completeness), droppedUngrounded: dropped };
  };
}

// ---------------- Product matching ----------------

export interface MatchEvidence {
  source: 'prospect' | 'research' | 'product';
  quote: string;
}

export interface MatchCandidate {
  productId: string;
  productName: string;
  productCategory: string;
  relevance: number; // 0..100
  confidence: 'low' | 'medium' | 'high';
  rationale: string;
  evidence: MatchEvidence[];
  origin: 'ai' | 'human';
}

export interface MatchResult {
  candidates: MatchCandidate[];
  droppedUnknownProduct: number;
  droppedUngrounded: number;
}

export const MATCH_SYSTEM = [
  'You match a B2B prospect to products from OUR catalogue (the PRODUCTS block). Recommend at most 5 products.',
  'Use ONLY product ids that appear in the PRODUCTS block. Never invent a product.',
  'Each candidate needs evidence: quotes copied EXACTLY from the PROSPECT, RESEARCH or PRODUCTS text, with "source" set to "prospect", "research" or "product". At least one quote must come from the prospect or research text.',
  'If nothing in the catalogue fits, return an empty list. Do not force a match.',
  'If the PROSPECT text says they are an existing client and lists products we have already quoted or supplied, prefer complementary products they do not have yet; do not recommend what they already have.',
  'Reply with JSON only: {"candidates": [{"product_id": string, "relevance": 0-100, "confidence": "low"|"medium"|"high", "rationale": string, "evidence": [{"source": string, "quote": string}]}]}'
].join('\n');

export function catalogueBlock(products: CatalogueProduct[]): string {
  return products.map((p) => `[id: ${p.id}]\n${productSourceText(p)}`).join('\n\n');
}

export function sanitizeMatch(products: CatalogueProduct[], prospectText: string, researchText: string) {
  const byId = new Map(products.map((p) => [p.id, p]));
  return (raw: unknown): MatchResult | null => {
    if (!raw || typeof raw !== 'object') return null;
    const list = (raw as Record<string, unknown>).candidates;
    if (!Array.isArray(list)) return null;
    let droppedUnknownProduct = 0;
    let droppedUngrounded = 0;
    const out: MatchCandidate[] = [];
    for (const item of list.slice(0, 10)) {
      const o = (item || {}) as Record<string, unknown>;
      const product = byId.get(str(o.product_id, 64));
      if (!product || out.some((c) => c.productId === product.id)) {
        droppedUnknownProduct += 1;
        continue;
      }
      const productText = productSourceText(product);
      const evidence: MatchEvidence[] = [];
      for (const e of arr(o.evidence).slice(0, 6)) {
        const eo = (e || {}) as Record<string, unknown>;
        const source = eo.source === 'prospect' || eo.source === 'research' || eo.source === 'product' ? eo.source : null;
        const quote = str(eo.quote, 400);
        if (!source) continue;
        const text = source === 'prospect' ? prospectText : source === 'research' ? researchText : productText;
        if (isGrounded(quote, [text])) evidence.push({ source, quote });
      }
      if (!evidence.some((e) => e.source !== 'product')) {
        droppedUngrounded += 1;
        continue;
      }
      const relevance = Math.max(0, Math.min(100, Math.round(Number(o.relevance) || 0)));
      const confidence = o.confidence === 'high' || o.confidence === 'medium' ? o.confidence : 'low';
      out.push({
        productId: product.id,
        productName: product.name,
        productCategory: product.category,
        relevance,
        confidence,
        rationale: str(o.rationale, 1200) || 'No rationale given.',
        evidence,
        origin: 'ai'
      });
      if (out.length === 5) break;
    }
    out.sort((a, b) => b.relevance - a.relevance);
    return { candidates: out, droppedUnknownProduct, droppedUngrounded };
  };
}

export type MatchDecision = 'accepted' | 'rejected';

export interface MatchReview {
  decisions: Record<string, MatchDecision>; // productId -> decision
  added: { productId: string; productName: string; productCategory: string; note: string }[];
  note: string;
}

/** Validates a reviewer's submission against the stored candidates and the live catalogue. */
export function validateMatchReview(
  input: unknown,
  candidates: MatchCandidate[],
  activeProducts: CatalogueProduct[]
): { ok: true; review: MatchReview } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') return { ok: false, error: 'Review payload missing.' };
  const o = input as Record<string, unknown>;
  const decisionsIn = (o.decisions && typeof o.decisions === 'object' ? o.decisions : {}) as Record<string, unknown>;
  const decisions: Record<string, MatchDecision> = {};
  for (const c of candidates) {
    const d = decisionsIn[c.productId];
    if (d !== 'accepted' && d !== 'rejected') return { ok: false, error: `Accept or reject every recommendation (missing: ${c.productName}).` };
    decisions[c.productId] = d;
  }
  const active = new Map(activeProducts.map((p) => [p.id, p]));
  const added: MatchReview['added'] = [];
  for (const a of arr(o.added).slice(0, 5)) {
    const ao = (a || {}) as Record<string, unknown>;
    const p = active.get(str(ao.productId, 64));
    if (!p) return { ok: false, error: 'An added product is not an active product of this organisation.' };
    if (candidates.some((c) => c.productId === p.id) || added.some((x) => x.productId === p.id)) continue;
    const note = str(ao.note, 500);
    if (note.length < 5) return { ok: false, error: `Say why ${p.name} was added (a short note).` };
    added.push({ productId: p.id, productName: p.name, productCategory: p.category, note });
  }
  return { ok: true, review: { decisions, added, note: str(o.note, 1000) } };
}

/** Products a pitch may mention: accepted AI candidates plus reviewer additions. */
export function acceptedProducts(candidates: MatchCandidate[], review: MatchReview | null): { productId: string; productName: string; why: string }[] {
  if (!review) return [];
  const fromAi = candidates
    .filter((c) => review.decisions[c.productId] === 'accepted')
    .map((c) => ({ productId: c.productId, productName: c.productName, why: c.rationale }));
  return [...fromAi, ...review.added.map((a) => ({ productId: a.productId, productName: a.productName, why: a.note }))];
}

// ---------------- Pitch ----------------

export interface PitchDraft {
  subject: string;
  body: string;
}

export const PITCH_SYSTEM = [
  'You write a short, personalised first-contact pitch from Nanta Tech to a prospect company, for a salesperson to review and send manually.',
  'Use ONLY: the PROSPECT text, the RESEARCH findings, and the APPROVED PRODUCTS list. Mention only products from APPROVED PRODUCTS.',
  'Do not invent facts about the prospect (no names, numbers, projects or news that are not in the text). Do not promise prices, discounts or delivery dates.',
  'If the PROSPECT text says they are an existing client, write as a follow-up to an existing relationship (thank them for working with us) and position the APPROVED PRODUCTS as an addition to what we already supply; do not invent project names, dates or results.',
  'Address the company, not a named person (use a neutral greeting). 120-220 words, plain text, professional, one clear call to action (a short call or demo).',
  'Reply with JSON only: {"subject": string (<= 120 chars), "body": string}'
].join('\n');

export function sanitizePitch(raw: unknown): PitchDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const subject = str(o.subject, 200);
  const body = str(o.body, 6000);
  if (!subject || body.length < 40) return null;
  return { subject, body };
}

// ---------------- Pitch workflow ----------------

export type PitchStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'superseded';
export type PitchAction = 'edit' | 'submit' | 'withdraw' | 'approve' | 'reject';

/**
 * The approval rules, in one place. The database enforces the same two
 * invariants independently (author ≠ approver CHECK; approved immutable).
 */
export function pitchActionAllowed(
  action: PitchAction,
  pitch: { status: PitchStatus; createdById: string },
  actor: { userId: string; canApprove: boolean; canEdit: boolean }
): { ok: true } | { ok: false; reason: string } {
  switch (action) {
    case 'edit':
      if (!actor.canEdit) return { ok: false, reason: 'You cannot edit pitches.' };
      return pitch.status === 'draft' ? { ok: true } : { ok: false, reason: `A ${pitch.status} pitch cannot be edited — create a new version.` };
    case 'submit':
      if (!actor.canEdit) return { ok: false, reason: 'You cannot submit pitches.' };
      return pitch.status === 'draft' ? { ok: true } : { ok: false, reason: 'Only a draft can be submitted for approval.' };
    case 'withdraw':
      if (pitch.createdById !== actor.userId) return { ok: false, reason: 'Only the author can withdraw a submission.' };
      return pitch.status === 'submitted' ? { ok: true } : { ok: false, reason: 'Only a submitted pitch can be withdrawn.' };
    case 'approve':
    case 'reject':
      // The concerned sales person (the pitch's author — the prospect's owner)
      // may decide their own pitch, as may any approver role. Changed on
      // request, Dec 2026: the "someone else approves" rule left pitches
      // waiting with nobody looking at them.
      if (!actor.canApprove && pitch.createdById !== actor.userId) return { ok: false, reason: 'Only the sales person who owns this prospect, or a manager/admin, can approve it.' };
      return pitch.status === 'submitted' ? { ok: true } : { ok: false, reason: 'Only a submitted pitch can be decided.' };
    default:
      return { ok: false, reason: 'Unknown action.' };
  }
}

// ---------------- Scoring v2: fit, not just stated need ----------------
//
// v1 gave 35 of 100 points to a STATED need, which a company list almost
// never contains — so nearly every prospect landed "disqualified" and was
// never pitched. v2 scores how well we FIT them (industry + how strongly our
// catalogue matches) and treats a stated need as a bonus. And it no longer
// throws prospects away: anything we have a product for gets pitched, the
// tone set by its tier.

export type ProspectTier = 'priority' | 'standard' | 'nurture' | 'no_fit';

export const TIER_LABEL: Record<ProspectTier, string> = {
  priority: 'Priority',
  standard: 'Good fit',
  nurture: 'Nurture',
  no_fit: 'No fit'
};

const V2_WEIGHTS = { industry_fit: 30, size_fit: 10, stated_need: 15, location_fit: 10, completeness: 5, product_fit: 30 } as const;

/** 0..1 from the strongest matched product (relevance, nudged by confidence). */
export function productFitOf(candidates: { relevance: number; confidence: string }[]): number {
  let best = 0;
  for (const c of candidates) {
    const boost = c.confidence === 'high' ? 1 : c.confidence === 'medium' ? 0.85 : 0.7;
    best = Math.max(best, (Math.max(0, Math.min(100, c.relevance)) / 100) * boost);
  }
  return best;
}

export function tierFor(value: number, productFit: number): ProspectTier {
  if (productFit <= 0) return 'no_fit';
  if (value >= 55) return 'priority';
  if (value >= 30) return 'standard';
  return 'nurture';
}

/** Re-scores with v2 once the product match is known. `qualified` now means "worth pitching". */
export function applyProductFit(score: ScoreResult, candidates: { relevance: number; confidence: string }[]): ScoreResult & { tier: ProspectTier; productFit: number; scoringVersion: 2 } {
  const fit = productFitOf(candidates);
  let value = Math.round(V2_WEIGHTS.completeness * Math.max(0, Math.min(1, score.completeness))) + Math.round(V2_WEIGHTS.product_fit * fit);
  for (const c of score.criteria) value += Math.round((V2_WEIGHTS[c.criterion] * c.rating) / 3);
  value = Math.max(0, Math.min(100, value));
  const tier = tierFor(value, fit);
  return { ...score, value, band: bandFor(value), qualified: tier !== 'no_fit', tier, productFit: Math.round(fit * 100) / 100, scoringVersion: 2 };
}
