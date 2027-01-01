import { describe, expect, it } from 'vitest';
import { sameOffer } from '@/lib/imd/sameOffer';
import type { Boq, BoqLine } from '@/lib/imd/pricing';

const line = (o: Partial<BoqLine> = {}) => ({ id: 'a', room: 'Kitchen', name: 'Base unit', spec: 'Finish: White', size: '600 × 720 mm', qty: 1, unit: 'nos', amount: 100, ...o }) as BoqLine;
const boq = (lines: BoqLine[], grand_total = 100) => ({ lines, totals: { grand_total } as Boq['totals'] });

describe('sameOffer', () => {
  it('ignores ids, which change when a design is saved', () => {
    expect(sameOffer(boq([line()]), boq([line({ id: 'b' })]))).toBe(true);
  });
  it('sees a new finish, size or room at the same price', () => {
    for (const o of [{ spec: 'Finish: Walnut' }, { size: '900 × 720 mm' }, { room: 'Utility' }]) expect(sameOffer(boq([line()]), boq([line(o)]))).toBe(false);
    expect(sameOffer(boq([line({ look: 'Shutter: White' })]), boq([line({ look: 'Shutter: Walnut' })]))).toBe(false);
  });
  it('sees a new total or an added item', () => {
    expect(sameOffer(boq([line()]), boq([line()], 120))).toBe(false);
    expect(sameOffer(boq([line()]), boq([line(), line()]))).toBe(false);
  });
  it('does not call an older version changed only because it has no look', () => {
    expect(sameOffer(boq([line()]), boq([line({ look: 'Shutter: White' })]))).toBe(true);
  });
});
