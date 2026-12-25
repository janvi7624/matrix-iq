// AI Client Acquisition — the automatic pipeline: research, score, product
// match and a pitch DRAFT in ONE model call instead of four.
//
// Why one call: the four-step flow re-sent the prospect text four times, the
// research three times and the catalogue twice, plus four system prompts.
// Here each is sent once and the catalogue descriptions are trimmed.
//
// Nothing is loosened by combining: every section goes through the same
// sanitizer the single steps use (verbatim evidence or it is dropped; only
// real catalogue ids; deterministic score). The pitch is additionally
// rejected if it names a catalogue product that did not survive matching.
// The result is a DRAFT — submit, a different approver and a person copying
// the text are all still required. Pure: no database, no provider.

import {
  type CatalogueProduct,
  type MatchResult,
  type PitchDraft,
  type ProspectFacts,
  type ResearchResult,
  type ScoreResult,
  sanitizeMatch,
  sanitizePitch,
  sanitizeResearch,
  sanitizeScore,
  applyProductFit
} from './intelligence';

export interface AutoResult {
  research: ResearchResult;
  score: ScoreResult | null;
  match: MatchResult | null;
  pitch: PitchDraft | null;
  /** Why no pitch was kept, when pitch is null. */
  pitchSkipped: string;
}

const DESC_MAX = 160;

/** The catalogue, compact: id, name, category and a trimmed description. */
export function compactCatalogue(products: CatalogueProduct[]): string {
  return products
    .map((p) => {
      const d = (p.description || '').replace(/\s+/g, ' ').trim();
      return `[id: ${p.id}] ${p.name}${p.category ? ` | ${p.category}` : ''}${d ? ` | ${d.length > DESC_MAX ? `${d.slice(0, DESC_MAX)}…` : d}` : ''}`;
    })
    .join('\n');
}

/** What a product quote may be grounded in, matching the compact catalogue line. */
function compactProducts(products: CatalogueProduct[]): CatalogueProduct[] {
  return products.map((p) => {
    const d = (p.description || '').replace(/\s+/g, ' ').trim();
    return { ...p, description: d.length > DESC_MAX ? d.slice(0, DESC_MAX) : d };
  });
}

export function autoSystemPrompt(products: CatalogueProduct[]): string {
  const lines = [...new Set(products.map((p) => p.category || p.name).filter(Boolean))].slice(0, 25).join('; ');
  return [
    'You are a B2B sales assistant for Nanta Tech (technology products and solutions). You have no web access.',
    'Inputs: PROSPECT (what we know, possibly an existing client) and PRODUCTS (our catalogue). Do four things:',
    '1 research: facts about the prospect ONLY from PROSPECT; each finding has "evidence" copied VERBATIM from PROSPECT. List unknowns. "general_context" = general industry notes, no claims about this company.',
    '2 score: rate 0-3 industry_fit, size_fit, stated_need, location_fit (Indian vendor). Rating >0 needs "evidence" copied VERBATIM from PROSPECT; else 0 with "".',
    `   Our product lines: ${lines || '(none)'}`,
    '3 match: at most 5 products, ONLY ids from PRODUCTS. Each needs evidence quotes copied VERBATIM, "source" = "prospect" or "product"; at least one from prospect (their industry, city or notes are valid prospect evidence). Match on likely FIT, not only stated need: if companies in their industry commonly use a product, include it with lower relevance/confidence. If they are an existing client, prefer products they do not have yet. Empty list only if truly nothing could be useful to them.',
    '4 pitch: if match is non-empty, a 120-220 word plain-text pitch for a salesperson to review and send manually. Mention ONLY matched products. Existing client: thank them and position the products as an addition. Neutral greeting, no named person, no invented facts, no prices/discounts/dates, one call to action. TONE: if no need is stated, write a low-pressure introduction (how companies in their industry use the product, offer a short call or a brochure) — never assume they need it. If a need IS stated, be direct about solving it. If match is empty, pitch = null.',
    'Never invent people, figures, projects, customers or news. Reply with compact JSON only:',
    '{"research":{"summary":str,"findings":[{"finding":str,"evidence":str}],"unknowns":[str],"general_context":str},"score":{"criteria":[{"criterion":str,"rating":0-3,"reasoning":str,"evidence":str}]},"match":{"candidates":[{"product_id":str,"relevance":0-100,"confidence":"low"|"medium"|"high","rationale":str,"evidence":[{"source":str,"quote":str}]}]},"pitch":{"subject":str,"body":str}|null}'
  ].join('\n');
}

/** True when the pitch names a catalogue product that is not among the matched ones. */
export function mentionsUnmatchedProduct(pitch: PitchDraft, products: CatalogueProduct[], matchedIds: Set<string>): string | null {
  const text = `${pitch.subject}\n${pitch.body}`.toLowerCase();
  const matchedNames = products.filter((p) => matchedIds.has(p.id)).map((p) => p.name.toLowerCase());
  for (const p of products) {
    if (matchedIds.has(p.id)) continue;
    const name = p.name.trim().toLowerCase();
    // Skip names too short to be meaningful, and names contained in a matched name.
    if (name.length < 5 || matchedNames.some((m) => m.includes(name))) continue;
    if (text.includes(name)) return p.name;
  }
  return null;
}

export function sanitizeAuto(prospectText: string, facts: ProspectFacts, products: CatalogueProduct[]) {
  const compact = compactProducts(products);
  return (raw: unknown): AutoResult | null => {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    const research = sanitizeResearch(prospectText)(r.research);
    if (!research) return null; // no usable research → treat the whole reply as unusable
    const researchText = research.findings.map((f) => f.evidence).join('\n');
    const rawScore = sanitizeScore([prospectText, researchText], facts)(r.score);
    const match = products.length ? sanitizeMatch(compact, prospectText, researchText)(r.match) : null;
    // v2: product fit counts, and anything we can sell to is worth pitching.
    const score = rawScore ? applyProductFit(rawScore, match?.candidates ?? []) : null;

    let pitch: PitchDraft | null = null;
    let pitchSkipped = '';
    if (!match || match.candidates.length === 0) {
      pitchSkipped = products.length ? 'No catalogue product fits this company, so no pitch was drafted.' : 'Your catalogue has no active products, so no pitch was drafted.';
    } else {
      pitch = sanitizePitch(r.pitch);
      if (!pitch) pitchSkipped = 'The AI did not return a usable pitch.';
      else {
        const stray = mentionsUnmatchedProduct(pitch, products, new Set(match.candidates.map((c) => c.productId)));
        if (stray) {
          pitch = null;
          pitchSkipped = `The draft mentioned "${stray}", which was not a matched product, so it was discarded.`;
        }
      }
    }
    return { research, score, match, pitch, pitchSkipped };
  };
}
