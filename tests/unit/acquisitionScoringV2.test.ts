import { describe, expect, it } from 'vitest';
import { applyProductFit, tierFor, type ScoreResult } from '../../lib/acquisition/intelligence';

const base = (ratings: Partial<Record<string, 0 | 1 | 2 | 3>>, completeness = 0.4): ScoreResult => ({
  criteria: (['industry_fit', 'size_fit', 'stated_need', 'location_fit'] as const).map((c) => ({ criterion: c, rating: ratings[c] ?? 0, reasoning: '', evidence: '' })),
  completeness,
  value: 0,
  band: 'cold',
  qualified: false,
  droppedUngrounded: 0
});

describe('scoring v2', () => {
  it('a typical sparse prospect with a product fit is pitchable (nurture/standard), not thrown away', () => {
    const s = applyProductFit(base({ industry_fit: 2 }), [{ relevance: 60, confidence: 'medium' }]);
    expect(s.qualified).toBe(true);
    expect(['nurture', 'standard']).toContain(s.tier);
  });

  it('no matched product is the only "no fit"', () => {
    const s = applyProductFit(base({ industry_fit: 3, size_fit: 3, stated_need: 3, location_fit: 3 }, 1), []);
    expect(s.tier).toBe('no_fit');
    expect(s.qualified).toBe(false);
  });

  it('strong fit + stated need is priority', () => {
    const s = applyProductFit(base({ industry_fit: 3, size_fit: 2, stated_need: 3, location_fit: 2 }, 0.8), [{ relevance: 90, confidence: 'high' }]);
    expect(s.tier).toBe('priority');
    expect(s.scoringVersion).toBe(2);
  });

  it('tier thresholds', () => {
    expect(tierFor(80, 0.5)).toBe('priority');
    expect(tierFor(40, 0.5)).toBe('standard');
    expect(tierFor(5, 0.2)).toBe('nurture');
    expect(tierFor(90, 0)).toBe('no_fit');
  });
});
