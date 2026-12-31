import type { Boq } from './pricing';

/**
 * Would the client read the same offer in both? Compares what a proposal
 * shows: the items, their sizes, finishes and prices, and the total. Used to
 * ask before a PDF or link is made from a version the design has moved on from.
 */
export function sameOffer(a: Pick<Boq, 'lines' | 'totals'>, b: Pick<Boq, 'lines' | 'totals'>): boolean {
  if (a.totals.grand_total !== b.totals.grand_total || a.lines.length !== b.lines.length) return false;
  return a.lines.every((x, i) => {
    const y = b.lines[i];
    return x.room === y.room && x.name === y.name && x.spec === y.spec && x.size === y.size && x.qty === y.qty && x.unit === y.unit && x.amount === y.amount
      // Versions saved before `look` existed do not have it.
      && (x.look === undefined || y.look === undefined || x.look === y.look);
  });
}
