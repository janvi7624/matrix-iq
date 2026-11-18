import { describe, it, expect } from 'vitest';
import { detectConflicts } from '../../lib/ai/knowledgeStore';

// detectConflicts is the one piece of the knowledge admin with real logic in
// it, and the one most able to mislead: it can only compare attributes
// somebody filled in, so an empty result has two very different meanings.

type Entry = Parameters<typeof detectConflicts>[0][number];

const entry = (over: Partial<Entry> = {}): Entry => ({
  id: 'k1',
  title: 'Robot X pricing',
  department_id: 'dept-robotics',
  status: 'approved',
  attributes: {},
  ...over
});

describe('detectConflicts', () => {
  it('flags two approved entries disagreeing on one attribute', () => {
    const { conflicts } = detectConflicts([
      entry({ id: 'k1', title: 'Price sheet 2026', attributes: { 'price.robotx.base': '45000' } }),
      entry({ id: 'k2', title: 'Dealer price list', attributes: { 'price.robotx.base': '52000' } })
    ]);

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].attribute).toBe('price.robotx.base');
    expect(conflicts[0].values.map((v) => v.value).sort()).toEqual(['45000', '52000']);
  });

  it('does not flag agreement', () => {
    const { conflicts } = detectConflicts([
      entry({ id: 'k1', attributes: { 'price.robotx.base': '45000' } }),
      entry({ id: 'k2', attributes: { 'price.robotx.base': '45000' } })
    ]);
    expect(conflicts).toHaveLength(0);
  });

  it('does not compare across departments', () => {
    // Two departments quoting different prices for their own products is
    // normal, not a conflict.
    const { conflicts } = detectConflicts([
      entry({ id: 'k1', department_id: 'dept-robotics', attributes: { 'price.base': '45000' } }),
      entry({ id: 'k2', department_id: 'dept-av', attributes: { 'price.base': '52000' } })
    ]);
    expect(conflicts).toHaveLength(0);
  });

  it('IGNORES drafts and archived entries', () => {
    // Only approved entries reach the model, so only they can contradict
    // each other in front of a customer.
    const { conflicts } = detectConflicts([
      entry({ id: 'k1', attributes: { 'price.base': '45000' } }),
      entry({ id: 'k2', status: 'draft', attributes: { 'price.base': '99999' } }),
      entry({ id: 'k3', status: 'archived', attributes: { 'price.base': '11111' } })
    ]);
    expect(conflicts).toHaveLength(0);
  });

  it('distinguishes "no conflicts" from "nothing to compare"', () => {
    // The honest part of the feature. attributes is a hand-edited JSONB
    // field, so an empty conflict list usually means nobody filled it in —
    // and those two must not look the same on screen.
    const nothingFilled = detectConflicts([entry({ id: 'k1' }), entry({ id: 'k2' })]);
    expect(nothingFilled.conflicts).toHaveLength(0);
    expect(nothingFilled.comparable).toBe(0);
    expect(nothingFilled.withoutAttributes).toBe(2);

    const genuinelyClean = detectConflicts([
      entry({ id: 'k1', attributes: { a: '1' } }),
      entry({ id: 'k2', attributes: { b: '2' } })
    ]);
    expect(genuinelyClean.conflicts).toHaveLength(0);
    expect(genuinelyClean.comparable).toBe(2);
    expect(genuinelyClean.withoutAttributes).toBe(0);
  });

  it('counts three-way disagreement as one conflict with three values', () => {
    const { conflicts } = detectConflicts([
      entry({ id: 'k1', attributes: { 'spec.reach': '900mm' } }),
      entry({ id: 'k2', attributes: { 'spec.reach': '850mm' } }),
      entry({ id: 'k3', attributes: { 'spec.reach': '1000mm' } })
    ]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].values).toHaveLength(3);
  });

  it('compares non-string values by their serialised form', () => {
    const { conflicts } = detectConflicts([
      entry({ id: 'k1', attributes: { 'price.base': 45000 } }),
      entry({ id: 'k2', attributes: { 'price.base': 52000 } })
    ]);
    expect(conflicts).toHaveLength(1);
  });

  it('survives a missing attributes object', () => {
    const { withoutAttributes } = detectConflicts([
      entry({ id: 'k1', attributes: undefined as unknown as Record<string, unknown> })
    ]);
    expect(withoutAttributes).toBe(1);
  });
});
