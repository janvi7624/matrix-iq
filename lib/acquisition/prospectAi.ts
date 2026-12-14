import type { ProspectRow, InsightRow } from './store';
import type { ProspectFacts, ResearchResult, MatchCandidate, MatchReview } from './intelligence';
import { asClientContext, clientContextText } from './clientContext';

// Small adapters between stored rows and the pure intelligence functions.

export function factsOf(p: ProspectRow): ProspectFacts {
  return {
    companyName: p.company_name,
    website: p.website,
    industry: p.industry,
    city: p.city,
    country: p.country,
    companySize: p.company_size,
    notes: p.notes,
    relationship: clientContextText(asClientContext(p.client_context))
  };
}

export function dataClassOf(p: ProspectRow): 'fixture' | 'real_lead' {
  // Fictional demo companies are fixtures; everything else is treated as real
  // business data and therefore only goes to providers approved for it.
  return p.is_sample ? 'fixture' : 'real_lead';
}

export function researchOf(row: InsightRow | undefined): ResearchResult | null {
  return row ? (row.payload as unknown as ResearchResult) : null;
}

/** RESEARCH block for later prompts: only grounded findings, each with its verbatim evidence. */
export function researchBlock(r: ResearchResult | null): string {
  if (!r || !r.findings?.length) return '(no verified research findings)';
  return r.findings.map((f) => `- ${f.finding} [evidence: "${f.evidence}"]`).join('\n');
}

/** What research may be quoted from: the verified evidence quotes only (they are verbatim prospect text). */
export function researchGroundText(r: ResearchResult | null): string {
  return r?.findings?.map((f) => f.evidence).join('\n') ?? '';
}

export function matchOf(row: InsightRow | undefined): { candidates: MatchCandidate[]; review: MatchReview | null } | null {
  if (!row) return null;
  const payload = row.payload as { candidates?: MatchCandidate[] };
  return { candidates: payload.candidates ?? [], review: (row.review as unknown as MatchReview) ?? null };
}
