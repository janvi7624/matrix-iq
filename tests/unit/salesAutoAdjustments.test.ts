import { describe, it, expect } from 'vitest';
import { applyAutoAdjustments, sanitizeAutoAdjustments } from '@/lib/salesAutoAdjustments';

describe('sales auto adjustments', () => {
  const M = ['Quotations Prepared'], C = ['AI', 'AV'];
  it('drops invalid rows', () => {
    const out = sanitizeAutoAdjustments([
      { measure: 'Quotations Prepared', channel: 'AI', projectId: 'p1', count: 2 },
      { measure: 'Other', channel: 'AI', projectId: 'p1', count: 2 },
      { measure: 'Quotations Prepared', channel: 'AI', projectId: '', count: 2 },
      { measure: 'Quotations Prepared', channel: 'AI', projectId: 'p1', count: 0 }
    ], M, C);
    expect(out).toHaveLength(1);
  });
  it('adds on top of auto counts', () => {
    const m = applyAutoAdjustments({ 'Quotations Prepared': { AI: 3 } }, [{ measure: 'Quotations Prepared', channel: 'AI', projectId: 'p', projectName: '', count: 2 }]);
    expect(m['Quotations Prepared'].AI).toBe(5);
  });
});
