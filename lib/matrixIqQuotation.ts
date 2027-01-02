import { formatMoney } from './format';
import type { DomainResult, LineItem } from './types';
import { ADMIN_DEPARTMENT, amcText, type ModuleBill } from './platform/modulePricing';
import { fromPaise, toPaise } from './platform/subscriptionPricing';

// A MatrixIQ subscription on a sales quotation: the priced modules, users and
// storage (lib/platform/modulePricing.ts) as quotation lines, and the one-time
// installation once however many months or years are quoted. Before GST — the
// quotation adds its own. Pure.

const n = (v: number) => v.toLocaleString('en-IN');
const names = (list: { name: string }[]) => list.map((m) => m.name).join(', ');

/** `periods`: how many months or years are quoted. Nothing picked gives no lines. */
export function matrixIqResult(bill: ModuleBill, periods: number): DomainResult {
  const count = bill.modules.length + bill.admin.modules.length;
  const qty = Math.max(1, Math.round(periods) || 1);
  const yearly = bill.cycle === 'yearly';
  const { admin, users, storage } = bill;

  // Each part's monthly amount, then what one billing period of it costs after the yearly discount.
  const parts: { description: string; monthly: number }[] = [];
  if (count) {
    if (bill.modules.length) parts.push({ description: `MatrixIQ modules — ${names(bill.modules)}`, monthly: bill.moduleTotal });
    if (admin.modules.length) parts.push({ description: `MatrixIQ ${ADMIN_DEPARTMENT} — ${names(admin.modules)}${admin.mode === 'free' ? ' (free)' : ''}`, monthly: admin.total });
    parts.push({ description: `MatrixIQ users — ${n(users.count)}${users.rate ? ` × ${formatMoney(users.rate)} a month` : ' (no charge per user)'}`, monthly: users.total });
    if (storage.gb) parts.push({ description: `MatrixIQ file storage — ${n(storage.gb)} GB${storage.total ? '' : ' (included)'}`, monthly: storage.total });
  }
  const keep = yearly ? 12 * (1 - bill.yearlyDiscountPct / 100) : 1;
  const paise = parts.map((p) => Math.round(toPaise(p.monthly) * keep));
  // The largest line takes any paisa of rounding, so the lines add up to the bill.
  const largest = paise.indexOf(Math.max(...paise));
  if (largest >= 0) paise[largest] += toPaise(bill.taxable) - paise.reduce((s, p) => s + p, 0);

  const discounted = yearly && bill.yearlyDiscountPct > 0 ? ` — yearly, ${bill.yearlyDiscountPct}% discount` : '';
  const lineItems = parts.map(
    (p, i): LineItem => ({ description: p.description + (paise[i] ? discounted : ''), qty, rate: fromPaise(paise[i]), amount: fromPaise(paise[i] * qty), unit: yearly ? 'Year' : 'Month' })
  );
  const installation = count ? bill.installation?.amount ?? 0 : 0;
  if (installation) {
    const where = bill.hosting === 'onprem' ? `own database and storage (on-premise)${bill.amc ? `. Annual maintenance (AMC): ${amcText(bill.amc)}` : ''}` : 'MatrixIQ cloud';
    lineItems.push({ description: `MatrixIQ installation, one time — ${where}`, qty: 1, rate: installation, amount: installation, unit: 'One time' });
  }
  const subtotal = fromPaise(paise.reduce((s, p) => s + p, 0) * qty + toPaise(installation));
  return {
    label: `MatrixIQ — ${n(count)} module${count === 1 ? '' : 's'}, ${n(users.count)} user${users.count === 1 ? '' : 's'}`,
    domainKey: 'ai',
    lineItems,
    subtotal,
    summary: [
      { label: 'Modules', value: n(count) },
      { label: 'Users', value: n(users.count) },
      { label: 'Billing', value: `${n(qty)} × ${yearly ? 'year' : 'month'}` },
      ...(installation ? [{ label: 'Installation', value: formatMoney(installation) }] : []),
      { label: 'Subtotal', value: formatMoney(subtotal) }
    ]
  };
}
