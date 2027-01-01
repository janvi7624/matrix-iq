'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Trash2 } from 'lucide-react';
import ModulePlanBuilder from '@/components/pricing/ModulePlanBuilder';
import { useModulePlan } from '@/components/pricing/useModulePlan';
import Select from '@/components/ui/Select';
import { useToast } from '@/components/ui/ToastProvider';
import type { ModulePricingCatalog, ModuleSelection } from '@/lib/platform/modulePricing';
import { parseCharges, quoteOf, type QuoteCharge } from '@/lib/platform/moduleQuote';
import type { PriceDiscount } from '@/lib/platform/subscriptionPricing';
import { Section } from './ui';
import styles from './platform.module.css';
import p from './pricingDashboard.module.css';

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
  organizations: { id: string; name: string }[];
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
  const [oneTime, setOneTime] = useState<Line[]>([{ description: 'Setup & onboarding', amount: '' }, { description: 'Integration', amount: '' }]);
  const [type, setType] = useState<PriceDiscount['type']>('percent');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);

  const discountValue = Number(value || 0);
  const discountError = !Number.isFinite(discountValue) || discountValue < 0 ? 'Discount must be 0 or more.' : type === 'percent' && discountValue > 100 ? 'Discount: at most 100%.' : '';
  const discount = useMemo<PriceDiscount | null>(() => (!discountError && discountValue > 0 ? { type, value: discountValue } : null), [type, discountValue, discountError]);
  const plan = useModulePlan(catalog, prefill?.selection, discount);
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
  const pickOrg = (id: string) => {
    const org = organizations.find((o) => o.id === id);
    setForm((f) => ({ ...f, organizationId: id, customerName: org && !f.customerName ? org.name : f.customerName }));
  };

  return (
    <div className={p.panel}>
      <Section title="Customer">
        <div className={styles.form}>
          <div className={styles.field}>
            <label htmlFor="q-org">Existing organization (optional)</label>
            <Select id="q-org" searchable value={form.organizationId} onChange={(e) => pickOrg(e.target.value)} disabled={busy}>
              <option value="">New customer</option>
              {organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
          </div>
          <div className={styles.field}><label htmlFor="q-name">Customer name *</label><input id="q-name" maxLength={200} value={form.customerName} onChange={set('customerName')} disabled={busy} /></div>
          <div className={styles.field}><label htmlFor="q-email">Email</label><input id="q-email" type="email" maxLength={255} value={form.customerEmail} onChange={set('customerEmail')} disabled={busy} /></div>
          <div className={styles.field}><label htmlFor="q-phone">Phone</label><input id="q-phone" maxLength={40} value={form.customerPhone} onChange={set('customerPhone')} disabled={busy} /></div>
          <div className={styles.field}><label htmlFor="q-valid">Valid until</label><input id="q-valid" type="date" value={form.validUntil} onChange={set('validUntil')} disabled={busy} /></div>
        </div>
      </Section>

      <ModulePlanBuilder
        plan={plan}
        quote={quote}
        problem={problem}
        disabled={busy}
        actions={
          <button type="button" className={styles.primary} onClick={save} disabled={busy || !!problem}>{busy ? 'Saving…' : 'Save quotation'}</button>
        }
      >
        <Section title="Discount, extra charges and notes" description="Only for this quotation. Leave an amount empty to leave the line out.">
          <div className={styles.form}>
            <div className={styles.field}>
              <label htmlFor="q-disc">Special discount</label>
              <input id="q-disc" type="number" min={0} step="0.01" value={value} placeholder="None" onChange={(e) => setValue(e.target.value)} disabled={busy} />
              <span className={styles.hint}>Off the modules, users, storage and Administration, not off the charges below.</span>
            </div>
            <div className={styles.field}>
              <label htmlFor="q-disc-type">Discount type</label>
              <Select id="q-disc-type" value={type} onChange={(e) => setType(e.target.value as PriceDiscount['type'])} disabled={busy}>
                <option value="percent">%</option>
                <option value="amount">₹ / month</option>
              </Select>
            </div>
            <Lines title="Other monthly charges" label="Monthly charge" lines={services} setLines={setServices} disabled={busy} />
            <Lines title="One-time charges" label="One-time charge" lines={oneTime} setLines={setOneTime} disabled={busy} />
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label htmlFor="q-notes">Notes (printed on the quotation)</label>
              <textarea id="q-notes" rows={3} maxLength={2000} value={form.notes} onChange={set('notes')} disabled={busy} />
            </div>
          </div>
        </Section>
      </ModulePlanBuilder>
    </div>
  );
}

function Lines({ title, label, lines, setLines, disabled }: { title: string; label: string; lines: Line[]; setLines: (l: Line[]) => void; disabled: boolean }) {
  const edit = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className={`${styles.field} ${styles.fieldWide}`} role="group" aria-label={title}>
      <label>{title}</label>
      {lines.map((l, i) => (
        <div key={i} className={p.chargeRow}>
          <input aria-label={`${label} ${i + 1} description`} placeholder="Description" maxLength={300} value={l.description} onChange={(e) => edit(i, { description: e.target.value })} disabled={disabled} />
          <input aria-label={`${label} ${i + 1} amount in rupees`} placeholder="₹" inputMode="decimal" value={l.amount} onChange={(e) => edit(i, { amount: e.target.value })} disabled={disabled} />
          <button type="button" className={`${styles.iconBtn} ${styles.iconBtnDanger}`} onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={disabled} aria-label={`Remove ${label.toLowerCase()} ${i + 1}`}><Trash2 size={15} /></button>
        </div>
      ))}
      <div><button type="button" className={styles.smallBtn} onClick={() => setLines([...lines, { description: '', amount: '' }])} disabled={disabled || lines.length >= 30}><Plus size={14} /> Add</button></div>
    </div>
  );
}
