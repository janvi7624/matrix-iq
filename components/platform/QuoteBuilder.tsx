'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Trash2 } from 'lucide-react';
import Select from '@/components/ui/Select';
import { useToast } from '@/components/ui/ToastProvider';
import { formatRupees, type PriceJson } from '@/lib/platform/subscriptionPricing';
import styles from './platform.module.css';

// Platform → Plans → Quotations → New. Standard or enterprise: a plan,
// employees, add-ons, and — for enterprise — agreed prices, a multiplier above
// the last tier, recurring services (dedicated support…), one-time charges
// (setup, integration…) and a discount. The breakdown comes from the server
// (/api/platform/quotes/preview) — the same calculation that saves it.

export interface QuotePlanOption {
  id: string;
  name: string;
  priceMonthly: number | null;
  includedEmployees: number | null;
  extraEmployeePrice: number | null;
  modules: string[];
}

export interface QuoteAddOnOption {
  key: string;
  name: string;
  price: number;
  charge: string;
  priceFrom: boolean;
  moduleKey: string | null;
}

interface Line {
  description: string;
  amount: string;
}

const emptyLine = (): Line => ({ description: '', amount: '' });

/** A quotation request from the pricing page, to start the quotation from. */
export interface QuotePrefill {
  requestId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  planId: string;
  cycle: 'monthly' | 'yearly';
  employees: number;
  addOns: string[];
  /** Negotiated plan price, ₹ / month (a custom plan's estimate); '' = list price. */
  planPrice: string;
  notes: string;
}

export default function QuoteBuilder({
  plans,
  addOns,
  organizations,
  defaultValidUntil,
  prefill,
  onDone
}: {
  plans: QuotePlanOption[];
  addOns: QuoteAddOnOption[];
  organizations: { id: string; name: string }[];
  /** yyyy-mm-dd, set by the page. */
  defaultValidUntil: string;
  prefill?: QuotePrefill | null;
  onDone?: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [form, setForm] = useState({
    organizationId: '',
    customerName: prefill?.customerName ?? '',
    customerEmail: prefill?.customerEmail ?? '',
    customerPhone: prefill?.customerPhone ?? '',
    planId: (prefill && plans.some((p) => p.id === prefill.planId) ? prefill.planId : null) ?? plans.find((p) => p.priceMonthly === null)?.id ?? plans[0]?.id ?? '',
    cycle: prefill?.cycle ?? ('yearly' as 'monthly' | 'yearly'),
    employees: prefill ? String(prefill.employees) : '200',
    validUntil: defaultValidUntil,
    notes: prefill?.notes ?? ''
  });
  const [neg, setNeg] = useState({ planPrice: prefill?.planPrice ?? '', includedEmployees: '', extraEmployeePrice: '', multiplier: '' });
  const [selected, setSelected] = useState<Record<string, string>>(() => Object.fromEntries((prefill?.addOns ?? []).map((k) => [k, ''])));
  const [services, setServices] = useState<Line[]>([{ description: 'Dedicated support', amount: '' }]);
  const [oneTime, setOneTime] = useState<Line[]>([{ description: 'Setup & onboarding', amount: '' }, { description: 'Integration', amount: '' }]);
  const [discount, setDiscount] = useState({ type: 'percent' as 'percent' | 'amount', value: '' });
  const [preview, setPreview] = useState<PriceJson | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const plan = plans.find((p) => p.id === form.planId);
  const inPlan = useMemo(() => new Set(plan?.modules ?? []), [plan]);
  const offered = addOns.filter((a) => !(a.moduleKey && inPlan.has(a.moduleKey)));

  const payload = useMemo(
    () => ({
      ...form,
      employees: Number(form.employees),
      addOns: Object.keys(selected).filter((k) => offered.some((a) => a.key === k)),
      negotiated: {
        ...neg,
        addOnPrices: Object.fromEntries(Object.entries(selected).filter(([, v]) => v !== ''))
      },
      services,
      oneTime,
      discount,
      // Links the saved quotation back to the request it answers.
      requestId: prefill?.requestId ?? null
    }),
    [form, neg, selected, services, oneTime, discount, offered, prefill]
  );

  useEffect(() => {
    const id = ++seq.current;
    const timer = setTimeout(async () => {
      const response = await fetch('/api/platform/quotes/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await response.json().catch(() => ({}));
      if (id !== seq.current) return;
      if (!response.ok) {
        setError(data?.error || 'Check the quotation.');
        setPreview(null);
      } else {
        setError('');
        setPreview(data as PriceJson);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [payload]);

  async function save() {
    setBusy(true);
    const response = await fetch('/api/platform/quotes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      toast.error(data?.error || 'Could not save the quotation.');
      return;
    }
    toast.success(`Quotation ${data.quote.number} saved.`);
    onDone?.();
    router.push(`/platform/plans/quotes/${data.quote.id}`);
  }

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const pickOrg = (id: string) => {
    const org = organizations.find((o) => o.id === id);
    setForm((f) => ({ ...f, organizationId: id, customerName: org && !f.customerName ? org.name : f.customerName }));
  };
  const lineEditor = (lines: Line[], setLines: (l: Line[]) => void, label: string) => (
    <div className={styles.fieldWide}>
      {lines.map((l, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
          <input aria-label={`${label} ${i + 1} description`} placeholder="Description" value={l.description} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} style={{ flex: 1 }} />
          <input aria-label={`${label} ${i + 1} amount`} placeholder="₹" inputMode="decimal" value={l.amount} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} style={{ width: 120 }} />
          <button type="button" className={`${styles.iconBtn} ${styles.iconBtnDanger}`} onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label={`Remove ${label} ${i + 1}`}><Trash2 size={15} /></button>
        </div>
      ))}
      <button type="button" className={styles.smallBtn} onClick={() => setLines([...lines, emptyLine()])}><Plus size={14} /> Add</button>
    </div>
  );

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 340px', gap: 20, alignItems: 'start' }}>
      <div className={styles.form}>
        <div className={styles.section}>Customer</div>
        <div className={styles.field}>
          <label>Existing organization (optional)</label>
          <Select searchable value={form.organizationId} onChange={(e) => pickOrg(e.target.value)} aria-label="Organization">
            <option value="">— New customer —</option>
            {organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </Select>
        </div>
        <div className={styles.field}><label htmlFor="q-name">Customer name</label><input id="q-name" value={form.customerName} onChange={set('customerName')} /></div>
        <div className={styles.field}><label htmlFor="q-email">Email</label><input id="q-email" type="email" value={form.customerEmail} onChange={set('customerEmail')} /></div>
        <div className={styles.field}><label htmlFor="q-phone">Phone</label><input id="q-phone" value={form.customerPhone} onChange={set('customerPhone')} /></div>

        <div className={styles.section}>Subscription</div>
        <div className={styles.field}>
          <label>Plan</label>
          <Select value={form.planId} onChange={set('planId')} aria-label="Plan">
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.priceMonthly === null ? 'quoted' : `${formatRupees(p.priceMonthly)}/mo`}</option>)}
          </Select>
        </div>
        <div className={styles.field}><label htmlFor="q-emp">Active employees</label><input id="q-emp" inputMode="numeric" value={form.employees} onChange={set('employees')} /></div>
        <div className={styles.field}>
          <label>Billing cycle</label>
          <Select value={form.cycle} onChange={set('cycle')} aria-label="Billing cycle">
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
          </Select>
        </div>
        <div className={styles.field}><label htmlFor="q-valid">Valid until</label><input id="q-valid" type="date" value={form.validUntil} onChange={set('validUntil')} /></div>

        <div className={styles.section}>Negotiated prices <span className={styles.muted} style={{ fontWeight: 400 }}>— empty = list price</span></div>
        <div className={styles.field}><label htmlFor="q-pp">Plan price, ₹ / month</label><input id="q-pp" inputMode="decimal" placeholder={plan?.priceMonthly === null ? 'Required' : String(plan?.priceMonthly ?? '')} value={neg.planPrice} onChange={(e) => setNeg({ ...neg, planPrice: e.target.value })} /></div>
        <div className={styles.field}><label htmlFor="q-ie">Employees included</label><input id="q-ie" inputMode="numeric" placeholder={plan?.includedEmployees === null ? 'Unlimited' : String(plan?.includedEmployees ?? '')} value={neg.includedEmployees} onChange={(e) => setNeg({ ...neg, includedEmployees: e.target.value })} /></div>
        <div className={styles.field}><label htmlFor="q-ee">Each extra employee, ₹ / month</label><input id="q-ee" inputMode="decimal" placeholder={plan?.extraEmployeePrice === null ? 'Custom' : String(plan?.extraEmployeePrice ?? '')} value={neg.extraEmployeePrice} onChange={(e) => setNeg({ ...neg, extraEmployeePrice: e.target.value })} /></div>
        <div className={styles.field}><label htmlFor="q-mult">Add-on multiplier (above the last tier)</label><input id="q-mult" inputMode="decimal" placeholder="e.g. 4" value={neg.multiplier} onChange={(e) => setNeg({ ...neg, multiplier: e.target.value })} /></div>

        <div className={styles.section}>Add-ons <span className={styles.muted} style={{ fontWeight: 400 }}>— features already in the plan aren’t listed</span></div>
        <div className={`${styles.fieldWide} ${styles.addOnList}`}>
          {offered.map((a) => {
            const on = a.key in selected;
            return (
              <div key={a.key} className={styles.addOnRow}>
                <input type="checkbox" checked={on} onChange={() => setSelected((s) => { const n = { ...s }; if (on) delete n[a.key]; else n[a.key] = ''; return n; })} aria-label={`Add ${a.name}`} />
                <span>{a.name}<span className={styles.muted}> · list {formatRupees(a.price)}{a.priceFrom ? '+' : ''} {a.charge === 'tiered' ? '× multiplier' : a.charge === 'perEmployee' ? 'per employee' : 'flat'}</span></span>
                {on ? <input inputMode="decimal" placeholder={`Agreed (${a.price})`} value={selected[a.key]} onChange={(e) => setSelected((s) => ({ ...s, [a.key]: e.target.value }))} aria-label={`${a.name} agreed price`} /> : <span />}
                <span className={styles.muted}>{on ? '/ month' : ''}</span>
              </div>
            );
          })}
          {offered.length === 0 && <span className={styles.muted}>This plan already includes every feature.</span>}
        </div>

        <div className={styles.section}>Recurring services, ₹ / month</div>
        {lineEditor(services, setServices, 'Recurring service')}
        <div className={styles.section}>One-time charges, ₹</div>
        {lineEditor(oneTime, setOneTime, 'One-time charge')}

        <div className={styles.section}>Discount &amp; notes</div>
        <div className={styles.field}>
          <label htmlFor="q-disc">Discount on the monthly amount</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <Select value={discount.type} onChange={(e) => setDiscount({ ...discount, type: e.target.value as 'percent' | 'amount' })} aria-label="Discount type">
              <option value="percent">%</option>
              <option value="amount">₹ / month</option>
            </Select>
            <input id="q-disc" inputMode="decimal" placeholder="None" value={discount.value} onChange={(e) => setDiscount({ ...discount, value: e.target.value })} />
          </div>
        </div>
        <div className={`${styles.field} ${styles.fieldWide}`}><label htmlFor="q-notes">Notes (printed on the quotation)</label><textarea id="q-notes" rows={3} value={form.notes} onChange={set('notes')} /></div>
      </div>

      <aside className={styles.quoteBox} style={{ position: 'sticky', top: 16 }}>
        <strong>Breakdown</strong>
        {error && <div className={styles.error}>{error}</div>}
        {preview && <QuoteBreakdown price={preview} />}
        <button type="button" className={styles.primary} onClick={save} disabled={busy || !preview || preview.requiresQuote || !form.customerName.trim()}>{busy ? 'Saving…' : 'Save quotation'}</button>
        {!form.customerName.trim() && <span className={styles.hint}>Enter the customer name to save.</span>}
      </aside>
    </div>
  );
}

/** The full price breakdown of a quotation — used by the builder and the quotation page. */
export function QuoteBreakdown({ price }: { price: PriceJson }) {
  const r = formatRupees;
  return (
    <div className={styles.billGrid}>
      {price.lines.map((l) => (
        <FragmentRow key={l.key} label={l.description} sub={l.quantity !== 1 ? `${l.quantity} × ${r(l.unit)}` : undefined} value={r(l.amount)} />
      ))}
      {price.monthlyDiscount > 0 && <FragmentRow label="Discount" value={`−${r(price.monthlyDiscount)}`} />}
      <span className={styles.quoteTotal}>Monthly subtotal</span>
      <span className={styles.quoteTotal}>{r(price.monthlySubtotal)}</span>
      {price.cycle === 'yearly' && (
        <>
          <FragmentRow label="Annual subtotal (× 12)" value={r(price.annualSubtotal)} />
          <FragmentRow label={`Annual discount (${price.annualDiscountPct}%)`} value={`−${r(price.annualDiscount)}`} />
        </>
      )}
      {price.oneTimeLines.map((l) => <FragmentRow key={l.key} label={`${l.description} (one-time)`} value={r(l.amount)} />)}
      <FragmentRow label="Taxable" value={r(price.due.taxable)} />
      <FragmentRow label={`GST (${price.gstRate}%)`} value={r(price.due.gst)} />
      <span className={styles.quoteTotal}>{price.cycle === 'yearly' ? 'Total for the first year' : 'Total for the first month'}</span>
      <span className={styles.quoteTotal}>{r(price.due.total)}</span>
      <span className={styles.muted}>Then per {price.cycle === 'yearly' ? 'year' : 'month'}</span>
      <span className={styles.muted}>{r(price.cycle === 'yearly' ? price.annualPayable : price.monthlyPayable)}</span>
      {price.skipped.length > 0 && <span className={styles.muted} style={{ gridColumn: '1 / -1' }}>Not charged: {price.skipped.map((s) => `${s.key} — ${s.reason}`).join('; ')}</span>}
      {price.requiresQuote && <span className={styles.negative} style={{ gridColumn: '1 / -1' }}>{price.quoteReasons.join(' ')}</span>}
    </div>
  );
}

function FragmentRow({ label, sub, value }: { label: string; sub?: string; value: string }) {
  return (
    <>
      <span>{label}{sub ? <span className={styles.muted}> · {sub}</span> : null}</span>
      <span>{value}</span>
    </>
  );
}
