'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Trash2 } from 'lucide-react';
import ModulePlanBuilder from '@/components/pricing/ModulePlanBuilder';
import { useModulePlan } from '@/components/pricing/useModulePlan';
import Select from '@/components/ui/Select';
import { useToast } from '@/components/ui/ToastProvider';
import type { Hosting, ModulePricingCatalog, ModuleSelection } from '@/lib/platform/modulePricing';
import { parseCharges, quoteOf, type QuoteCharge } from '@/lib/platform/moduleQuote';
import type { PriceDiscount } from '@/lib/platform/subscriptionPricing';
import Link from '@/components/ui/AppLink';
import { formatRupees } from '@/lib/platform/subscriptionPricing';
import styles from './platform.module.css';
import q from './quoteBuilder.module.css';

// Platform → Pricing → Quotations → New: who it is for, then the same module
// picker customers use, with a discount and any extra charges agreed for this
// customer. The server prices it again when it is saved.

interface Line {
  description: string;
  amount: string;
}

/** A subscription request to start the quotation from. */
export interface QuotePrefill {
  requestId: string;
  organizationId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  selection: Partial<ModuleSelection>;
  notes: string;
}

/** The rows as charges, or what is wrong with them. */
function readCharges(lines: Line[], key: string, label: string): { charges: QuoteCharge[]; error: string } {
  try {
    return { charges: parseCharges(lines, key, label), error: '' };
  } catch (error) {
    return { charges: [], error: error instanceof Error ? error.message : 'Check the charges.' };
  }
}

export default function QuoteBuilder({
  catalog,
  organizations,
  defaultValidUntil,
  prefill
}: {
  catalog: ModulePricingCatalog;
  /** `installed`: hostings it already has, so their installation isn't quoted again. */
  organizations: { id: string; name: string; installed: Hosting[] }[];
  /** yyyy-mm-dd, set by the page. */
  defaultValidUntil: string;
  prefill?: QuotePrefill | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [form, setForm] = useState({
    organizationId: prefill?.organizationId ?? '',
    customerName: prefill?.customerName ?? '',
    customerEmail: prefill?.customerEmail ?? '',
    customerPhone: prefill?.customerPhone ?? '',
    validUntil: defaultValidUntil,
    notes: prefill?.notes ?? ''
  });
  const [services, setServices] = useState<Line[]>([{ description: 'Dedicated support', amount: '' }]);
  const [oneTime, setOneTime] = useState<Line[]>([{ description: 'Integration', amount: '' }]);
  const [type, setType] = useState<PriceDiscount['type']>('percent');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);

  const discountValue = Number(value || 0);
  const discountError = !Number.isFinite(discountValue) || discountValue < 0 ? 'Discount must be 0 or more.' : type === 'percent' && discountValue > 100 ? 'Discount: at most 100%.' : '';
  const discount = useMemo<PriceDiscount | null>(() => (!discountError && discountValue > 0 ? { type, value: discountValue } : null), [type, discountValue, discountError]);
  const plan = useModulePlan(catalog, prefill?.selection, discount, organizations.find((o) => o.id === form.organizationId)?.installed);
  const monthly = useMemo(() => readCharges(services, 'services', 'Monthly charge'), [services]);
  const once = useMemo(() => readCharges(oneTime, 'oneTime', 'One-time charge'), [oneTime]);
  const quote = useMemo(() => quoteOf(plan.bill, monthly.charges, once.charges), [plan.bill, monthly.charges, once.charges]);
  const problem = plan.problem || monthly.error || once.error || discountError || (form.customerName.trim() ? '' : 'Enter the customer name.');

  async function save() {
    setBusy(true);
    try {
      const response = await fetch('/api/platform/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, selection: plan.selection, discount, services, oneTime, requestId: prefill?.requestId ?? null })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return void toast.error(data?.error || 'Could not save the quotation.');
      toast.success(`Quotation ${data.quote.number} saved.`);
      router.push(`/platform/plans/quotes/${data.quote.id}`);
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  }

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const [existing, setExisting] = useState(!!prefill?.organizationId);
  const pickOrg = (id: string) => {
    const org = organizations.find((o) => o.id === id);
    setForm((f) => ({ ...f, organizationId: id, customerName: org && !f.customerName ? org.name : f.customerName }));
  };
  const chooseExisting = (on: boolean) => {
    setExisting(on);
    if (!on) setForm((f) => ({ ...f, organizationId: '' }));
  };
  const daysFromToday = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const hasAdmin = catalog.modules.some((m) => m.isAdmin);
  const extrasStep = 2 + (hasAdmin ? 5 : 4);
  const orgName = organizations.find((o) => o.id === form.organizationId)?.name;

  const customerStep = (
    <section className={q.step} aria-labelledby="q-customer">
      <header className={q.stepHead}>
        <div>
          <h2 id="q-customer">1. Customer</h2>
          <p>Who the quotation is for. Only the name is required.</p>
        </div>
        <div className={q.switch} role="group" aria-label="Customer type">
          <button type="button" aria-pressed={!existing} onClick={() => chooseExisting(false)} disabled={busy}>New customer</button>
          <button type="button" aria-pressed={existing} onClick={() => chooseExisting(true)} disabled={busy || !organizations.length}>Existing organization</button>
        </div>
      </header>
      <div className={q.grid}>
        {existing && (
          <div className={`${q.field} ${q.wide}`}>
            <label htmlFor="q-org">Organization</label>
            <Select id="q-org" searchable value={form.organizationId} onChange={(e) => pickOrg(e.target.value)} disabled={busy}>
              <option value="">Pick an organization</option>
              {organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
            <span className={q.hint}>The quotation is linked to this organization. The name below is what is printed.</span>
          </div>
        )}
        <div className={`${q.field} ${q.wide}`}><label htmlFor="q-name">Customer name *</label><input id="q-name" maxLength={200} placeholder="Company or person" value={form.customerName} onChange={set('customerName')} disabled={busy} /></div>
        <div className={q.field}><label htmlFor="q-email">Email</label><input id="q-email" type="email" maxLength={255} placeholder="name@company.com" value={form.customerEmail} onChange={set('customerEmail')} disabled={busy} /></div>
        <div className={q.field}><label htmlFor="q-phone">Phone</label><input id="q-phone" type="tel" maxLength={40} placeholder="+91" value={form.customerPhone} onChange={set('customerPhone')} disabled={busy} /></div>
        <div className={q.field}>
          <label htmlFor="q-valid">Valid until</label>
          <input id="q-valid" type="date" value={form.validUntil} onChange={set('validUntil')} disabled={busy} />
        </div>
        <div className={q.field}>
          <span className={q.label}>Quick pick</span>
          <div className={q.chips}>
            {[15, 30, 60, 90].map((days) => {
              const date = daysFromToday(days);
              return <button key={days} type="button" className={`${q.chip} ${form.validUntil === date ? q.chipOn : ''}`} onClick={() => setForm((f) => ({ ...f, validUntil: date }))} disabled={busy}>{days} days</button>;
            })}
          </div>
        </div>
      </div>
    </section>
  );

  return (
    <ModulePlanBuilder
      plan={plan}
      quote={quote}
      problem={problem}
      disabled={busy}
      before={customerStep}
      firstStep={2}
      summaryTop={
        <div className={q.for}>
          <small>Quotation for</small>
          <strong className={form.customerName.trim() ? '' : q.forEmpty}>{form.customerName.trim() || 'No customer yet'}</strong>
          {orgName && orgName !== form.customerName.trim() && <span>{orgName}</span>}
          {form.validUntil && <span>Valid until {new Date(`${form.validUntil}T00:00:00`).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</span>}
        </div>
      }
      actions={
        <>
          <button type="button" className={styles.primary} onClick={save} disabled={busy || !!problem}>{busy ? 'Saving…' : 'Save quotation'}</button>
          <Link href="/platform/plans/quotes" className={q.cancel}>Cancel</Link>
        </>
      }
    >
      <section className={q.step} aria-labelledby="q-extras">
        <header className={q.stepHead}>
          <div>
            <h2 id="q-extras">{extrasStep}. Discount, extra charges and notes</h2>
            <p>Only for this quotation. A line with no amount is left out.</p>
          </div>
        </header>
        <div className={q.grid}>
          <div className={`${q.field} ${q.wide}`}>
            <label htmlFor="q-disc">Special discount</label>
            <div className={q.amount}>
              <input id="q-disc" type="number" min={0} max={type === 'percent' ? 100 : undefined} step="0.01" value={value} placeholder="No discount" onChange={(e) => setValue(e.target.value)} disabled={busy} />
              <div className={q.unit} role="group" aria-label="Discount type">
                <button type="button" aria-pressed={type === 'percent'} onClick={() => setType('percent')} disabled={busy}>%</button>
                <button type="button" aria-pressed={type === 'amount'} onClick={() => setType('amount')} disabled={busy}>₹ / month</button>
              </div>
            </div>
            {discountError ? (
              <span className={q.error}>{discountError}</span>
            ) : (
              <span className={q.hint}>
                {plan.bill.specialDiscount > 0 && <span className={q.saving}>Saves {formatRupees(plan.bill.specialDiscount)} a month. </span>}
                Off the modules, users, storage and Administration, not off the installation or the charges below.
              </span>
            )}
          </div>
          <Lines title="Other monthly charges" label="Monthly charge" unit="/ month" lines={services} setLines={setServices} disabled={busy} />
          <Lines title="One-time charges" label="One-time charge" unit="once" lines={oneTime} setLines={setOneTime} disabled={busy} />
          <div className={`${q.field} ${q.wide}`}>
            <label htmlFor="q-notes">Notes</label>
            <textarea id="q-notes" rows={3} maxLength={2000} placeholder="Printed on the quotation, e.g. payment terms or what is included." value={form.notes} onChange={set('notes')} disabled={busy} />
            <span className={q.counter}>{form.notes.length.toLocaleString('en-IN')} / 2,000</span>
          </div>
        </div>
      </section>
    </ModulePlanBuilder>
  );
}

function Lines({ title, label, unit, lines, setLines, disabled }: { title: string; label: string; unit: string; lines: Line[]; setLines: (l: Line[]) => void; disabled: boolean }) {
  const edit = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((sum, l) => sum + (Number(l.amount) > 0 ? Number(l.amount) : 0), 0);
  return (
    <div className={`${q.field} ${q.wide}`} role="group" aria-label={title}>
      <span className={q.label}>{title}</span>
      <div className={q.charges}>
        <div className={q.chargesHead} aria-hidden="true"><span>Description</span><span className={q.num}>Amount (₹)</span><span /></div>
        {lines.map((l, i) => (
          <div key={i} className={q.chargeRow}>
            <input aria-label={`${label} ${i + 1} description`} placeholder="Description" maxLength={300} value={l.description} onChange={(e) => edit(i, { description: e.target.value })} disabled={disabled} />
            <input className={q.num} aria-label={`${label} ${i + 1} amount in rupees`} placeholder="0" inputMode="decimal" value={l.amount} onChange={(e) => edit(i, { amount: e.target.value })} disabled={disabled} />
            <button type="button" className={q.remove} onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={disabled} aria-label={`Remove ${label.toLowerCase()} ${i + 1}`}><Trash2 size={15} /></button>
          </div>
        ))}
        {!lines.length && <div className={q.empty}>No {title.toLowerCase()}.</div>}
        <div className={q.chargesFoot}>
          <button type="button" className={q.add} onClick={() => setLines([...lines, { description: '', amount: '' }])} disabled={disabled || lines.length >= 30}><Plus size={14} /> Add line</button>
          <span className={q.num}><strong>{formatRupees(total)}</strong> {unit}</span>
          <span />
        </div>
      </div>
    </div>
  );
}
