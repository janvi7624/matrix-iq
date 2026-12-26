import { GST_RATE_PERCENT } from './format';
import type { LineItem } from './types';

// The GST row(s) in a quotation's totals block. Ordinary quotations are 18%
// throughout. Interior quotations set GST per item, so their lines carry a
// rate and amount, and the total is shown split by rate.

/** Interior quotations saved before lines carried a rate mark non-18% lines only in the description. */
const OTHER_RATE_MARK = / · GST \d+(\.\d+)?%$/;

export function gstRows(lineItems: LineItem[], gstAmount: number): { label: string; amount: number }[] {
  if (lineItems.length && lineItems.every((l) => typeof l.gstPercent === 'number' && typeof l.gstAmount === 'number')) {
    const byRate = new Map<number, number>();
    for (const l of lineItems) byRate.set(l.gstPercent!, (byRate.get(l.gstPercent!) || 0) + l.gstAmount!);
    const sum = [...byRate.values()].reduce((s, a) => s + a, 0);
    const rows = [...byRate].filter(([, a]) => a).sort(([a], [b]) => a - b);
    // Only split when the parts add up to the GST actually charged.
    if (rows.length && Math.abs(sum - gstAmount) < 0.005) return rows.map(([rate, amount]) => ({ label: `GST (${rate}%)`, amount }));
  }
  const otherRates = lineItems.some((l) => (typeof l.gstPercent === 'number' && l.gstPercent !== GST_RATE_PERCENT) || OTHER_RATE_MARK.test(l.description || ''));
  // The split is not known: no rate is better than a wrong one.
  return [{ label: otherRates ? 'GST' : `GST (${GST_RATE_PERCENT}%)`, amount: gstAmount }];
}
