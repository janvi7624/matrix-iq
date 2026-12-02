import { describe, it, expect } from 'vitest';
import { projectProgressPercent } from '../../lib/projectStages';

describe('projectProgressPercent', () => {
  const quoted = 1650000;

  it('only a WON deal reads 100%', () => {
    expect(projectProgressPercent({ stage: 'commit', status: 'won', quote_value: quoted })).toBe(100);
    expect(projectProgressPercent({ stage: 'commit', status: 'active', quote_value: quoted })).toBe(83);
  });

  it('a retired PO Received stage on an open deal is Commit, not 100% — the reported bug', () => {
    expect(projectProgressPercent({ stage: 'po_received', status: 'active', quote_value: quoted })).toBe(83);
    expect(projectProgressPercent({ stage: 'completed', status: 'on_hold', quote_value: quoted })).toBe(83);
  });

  it('with no quotation the bar stops before the Quotation step, however far the stage moved', () => {
    expect(projectProgressPercent({ stage: 'po_received', status: 'active', quote_value: '' })).toBe(33);
    expect(projectProgressPercent({ stage: 'negotiation', status: 'active', quote_value: '' })).toBe(33);
    expect(projectProgressPercent({ stage: 'quotation', status: 'active', quote_value: 0 })).toBe(33);
  });

  it('early stages are unaffected by a missing quotation', () => {
    expect(projectProgressPercent({ stage: 'prospect', status: 'active', quote_value: '' })).toBe(17);
    expect(projectProgressPercent({ stage: 'demo', status: 'active', quote_value: '' })).toBe(33);
  });

  it('counts each reached step out of the pipeline plus Won', () => {
    expect(projectProgressPercent({ stage: 'quotation', status: 'active', quote_value: quoted })).toBe(50);
    expect(projectProgressPercent({ stage: 'negotiation', status: 'active', quote_value: quoted })).toBe(67);
  });

  it('closed lost reads 0 (the caller prints "Closed Lost")', () => {
    expect(projectProgressPercent({ stage: 'closed_lost', status: 'lost', quote_value: quoted })).toBe(0);
  });
});
