import type { AIPromptBlock, Sanitizer } from '../ai/types';
import type { CadModule } from './cadMatch';

// The AI half of CAD matching: prompt and reply check. Pure. Only block and
// layer names, sizes and quantities are sent: no client, project or room text.

export const CAD_MATCH_VERSION = 'imd-cad-1';
export const MAX_CAD_GROUPS = 40;
/** Per organization per 24 hours: one drawing needs one call. */
export const CAD_MATCH_DAILY_LIMIT = 60;

export interface CadMatchInput { id: string; block: string; layer: string; width_mm: number; depth_mm: number; qty: number }
export interface CadMatchReply { matches: { id: string; moduleId: string | null; confidence: number }[] }

export const CAD_MATCH_SYSTEM = `You match furniture blocks from an interior floor plan (CAD) to modules in a furniture catalogue.
Judge by the block name (often abbreviated, misspelt or in an Indian language) and by the footprint in mm.
If the name says nothing and the size fits several modules, or nothing in the catalogue is the same kind of thing, answer null. A wrong match costs more than no match.
Reply with JSON only: {"matches":[{"id":"g1","module":"M3","confidence":80}]}. "module" is a module number from the list or null. "confidence" is 0 to 100. One entry per block.`;

/** Untrusted request body → at most MAX_CAD_GROUPS clean rows. */
export function cleanCadGroups(v: unknown): CadMatchInput[] {
  const size = (x: unknown) => Math.max(0, Math.min(100_000, Math.round(Number(x) || 0)));
  return (Array.isArray(v) ? v : []).slice(0, MAX_CAD_GROUPS).flatMap((g0) => {
    const g = (g0 || {}) as Record<string, unknown>;
    if (typeof g.id !== 'string' || !/^g\d{1,5}$/.test(g.id) || typeof g.block !== 'string' || !g.block.trim()) return [];
    const text = (x: unknown) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    return [{ id: g.id, block: text(g.block), layer: text(g.layer), width_mm: size(g.width_mm), depth_mm: size(g.depth_mm), qty: Math.max(1, size(g.qty)) }];
  });
}

export function cadMatchBlocks(groups: CadMatchInput[], modules: CadModule[]): AIPromptBlock[] {
  return [
    { label: 'Catalogue modules', content: modules.map((m, i) => `M${i + 1}: ${m.name} (${m.category})${m.width_mm && m.depth_mm ? ` ${m.width_mm}x${m.depth_mm}` : ''}`).join('\n') },
    { label: 'Blocks in the drawing', untrusted: true, content: groups.map((g) => `${g.id}: "${g.block}" layer "${g.layer}" ${g.width_mm}x${g.depth_mm} qty ${g.qty}`).join('\n') }
  ];
}

/** Keeps only blocks that were asked about and modules that exist. */
export function sanitizeCadMatch(groups: CadMatchInput[], modules: CadModule[]): Sanitizer<CadMatchReply> {
  const asked = new Set(groups.map((g) => g.id));
  return (raw) => {
    const list = (raw as { matches?: unknown } | null)?.matches;
    if (!Array.isArray(list)) return null;
    const seen = new Set<string>();
    const matches = list.flatMap((m0) => {
      const m = (m0 || {}) as Record<string, unknown>;
      if (typeof m.id !== 'string' || !asked.has(m.id) || seen.has(m.id)) return [];
      seen.add(m.id);
      const n = typeof m.module === 'string' ? /^M(\d{1,5})$/.exec(m.module.trim()) : null;
      const mod = n ? modules[Number(n[1]) - 1] : undefined;
      return [{ id: m.id, moduleId: mod?.id ?? null, confidence: Math.max(0, Math.min(100, Math.round(Number(m.confidence) || 0))) }];
    });
    return { matches };
  };
}
