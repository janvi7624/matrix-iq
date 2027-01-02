'use client';

import { FormEvent, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Invoice, Payment } from '@/lib/platform/billing';
import {
  INVOICE_KIND_LABEL,
  INVOICE_KINDS,
  INVOICE_STATUS_LABEL,
  PAYMENT_METHOD_LABEL,
  type InvoiceKind,
  type InvoiceStatus
} from '@/lib/platform/invoiceRules';
import styles from './platform.module.css';
import Select from '@/components/ui/Select';
import Dropdown from '@/components/ui/Dropdown';
import FilterBar from '@/components/ui/FilterBar';
import Input from '@/components/ui/Input';
import LinkRow from './LinkRow';

// Billing (docs/enterprise-saas-audit.md §5.2): every invoice and what was
// paid against it; monthly subscription invoices generated from what each
// organization pays every month; one-off invoices made of lines; offline
// payments waiting for verification.

interface OrgOption {
  id: string;
  name: string;
  plan: string;
}

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const STATUS_BADGE: Record<InvoiceStatus, string> = {
  draft: '',
  issued: styles.badge_trial,
  partially_paid: styles.badge_suspended,
  paid: styles.badge_active,
  void: styles.badge_cancelled
};

function monthBounds(today: string): { start: string; end: string; due: string; month: string } {
  const [y, m] = today.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { start: `${y}-${mm}-01`, end: `${y}-${mm}-${String(last).padStart(2, '0')}`, due: `${y}-${mm}-${String(Math.min(15, last)).padStart(2, '0')}`, month: `${y}-${mm}` };
}

interface LineRow { description: string; quantity: string; unitPrice: string }

export default function BillingView({
  invoices,
  pendingPayments,
  orgs,
  today,
  summary,
  defaultGstRate,
  gstRegistered,
  canManage
}: {
  invoices: Invoice[];
  pendingPayments: Payment[];
  orgs: OrgOption[];
  today: string;
  summary: { outstanding: number; overdueCount: number; paidThisMonth: number; drafts: number; toVerify: number };
  defaultGstRate: number;
  gstRegistered: boolean;
  canManage: boolean;
}) {
  const router = useRouter();
  const bounds = monthBounds(today);
  const [filter, setFilter] = useState<InvoiceStatus | 'all'>('all');
  const [kindFilter, setKindFilter] = useState<InvoiceKind | 'all'>('all');
  const [panel, setPanel] = useState<'' | 'new' | 'generate'>('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const shown = useMemo(
    () => invoices.filter((i) => (filter === 'all' || i.status === filter) && (kindFilter === 'all' || i.kind === kindFilter)),
    [filter, kindFilter, invoices]
  );

  async function call(url: string, method: string, body: unknown): Promise<Record<string, unknown> | null> {
    setBusy(true);
    setError('');
    setMessage('');
    const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(data?.error || 'Something went wrong.');
      return null;
    }
    return data;
  }

  return (
    <>
      <div className={styles.stats}>
        <div className={styles.stat}><div className={styles.statValue}>{inr(summary.outstanding)}</div><div className={styles.statLabel}>Outstanding (issued, unpaid)</div></div>
        <div className={styles.stat}><div className={styles.statValue}>{summary.overdueCount}</div><div className={styles.statLabel}>Overdue invoices</div></div>
        <div className={styles.stat}><div className={styles.statValue}>{inr(summary.paidThisMonth)}</div><div className={styles.statLabel}>Verified this month</div></div>
        <div className={styles.stat}><div className={styles.statValue}>{summary.toVerify}</div><div className={styles.statLabel}>Payments to verify</div></div>
      </div>

      {!gstRegistered && (
        <div className={styles.notice}>No seller GSTIN is set in GST settings below, so new invoices carry no GST. Set it to charge GST.</div>
      )}
      {error && <div className={styles.error} role="alert">{error}</div>}
      {message && <div className={styles.success} role="status">{message}</div>}

      {canManage && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className={styles.primary} onClick={() => setPanel(panel === 'generate' ? '' : 'generate')}>{panel === 'generate' ? 'Close' : 'Generate monthly invoices'}</button>
          <button type="button" className={styles.secondary} onClick={() => setPanel(panel === 'new' ? '' : 'new')}>{panel === 'new' ? 'Close' : '+ One-off invoice'}</button>
        </div>
      )}

      {panel === 'generate' && (
        <GenerateForm
          orgs={orgs}
          month={bounds.month}
          busy={busy}
          onSubmit={async (body) => {
            const data = await call('/api/platform/invoices/generate', 'POST', body);
            if (!data) return;
            const created = (data.created as { number: string }[]) ?? [];
            const skipped = (data.skipped as { name: string; reason: string }[]) ?? [];
            setMessage(`${created.length} draft invoice(s) created${created.length ? `: ${created.map((c) => c.number).join(', ')}` : ''}.${skipped.length ? ` Skipped — ${skipped.map((s) => `${s.name}: ${s.reason}`).join(' · ')}` : ''}`);
            router.refresh();
          }}
        />
      )}

      {panel === 'new' && (
        <NewInvoiceForm
          orgs={orgs}
          bounds={bounds}
          defaultGstRate={defaultGstRate}
          busy={busy}
          onSubmit={async (body) => {
            const data = await call('/api/platform/invoices', 'POST', body);
            if (!data) return;
            router.push(`/platform/billing/${(data.invoice as Invoice).id}`);
          }}
        />
      )}

      {pendingPayments.length > 0 && (
        <section className={styles.card}>
          <div style={{ padding: '14px 20px' }}><strong>Payments waiting for verification</strong></div>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead><tr><th>Invoice</th><th>Organization</th><th>Amount</th><th>Method</th><th>Reference</th><th>Paid on</th><th>Recorded by</th><th className={styles.actionsCell}>Actions</th></tr></thead>
              <tbody>
                {pendingPayments.map((p) => (
                  <LinkRow key={p.id} href={`/platform/billing/${p.invoice_id}`} label={`Payment on ${p.invoice_number}`} canEdit={canManage}>
                    <td><strong>{p.invoice_number}</strong></td>
                    <td>{p.organization_name}</td>
                    <td>{inr(p.amount)}</td>
                    <td>{PAYMENT_METHOD_LABEL[p.method]}</td>
                    <td>{p.reference || <span className={styles.muted}>—</span>}{p.proof && <div className={styles.muted}>Proof attached</div>}</td>
                    <td>{p.paid_on}</td>
                    <td className={styles.muted}>{p.recorded_by}</td>
                  </LinkRow>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className={styles.card}>
        <FilterBar>
          <Dropdown
            value={filter}
            onChange={(v) => setFilter((v || 'all') as InvoiceStatus | 'all')}
            clearable={false}
            label="Status"
            ariaLabel="Filter invoices by status"
            options={(['all', 'draft', 'issued', 'partially_paid', 'paid', 'void'] as const).map((s) => ({
              value: s,
              label: s === 'all' ? 'All invoices' : INVOICE_STATUS_LABEL[s],
              count: s === 'all' ? invoices.length : invoices.filter((i) => i.status === s).length
            }))}
          />
          <Dropdown
            value={kindFilter}
            onChange={(v) => setKindFilter((v || 'all') as InvoiceKind | 'all')}
            clearable={false}
            label="Type"
            ariaLabel="Filter invoices by type"
            options={(['all', ...INVOICE_KINDS] as const).map((k) => ({
              value: k,
              label: k === 'all' ? 'All types' : INVOICE_KIND_LABEL[k],
              count: k === 'all' ? invoices.length : invoices.filter((i) => i.kind === k).length
            }))}
          />
        </FilterBar>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Invoice</th><th>Organization</th><th>Type</th><th>Period</th><th>Total</th><th>Paid</th><th>Due</th><th>Status</th><th className={styles.actionsCell}>Actions</th></tr></thead>
            <tbody>
              {shown.length === 0 && <tr><td colSpan={9} className={styles.muted}>No invoices.</td></tr>}
              {shown.map((i) => {
                const open = i.status === 'issued' || i.status === 'partially_paid';
                const overdue = open && i.due_date && i.due_date < today;
                return (
                  <LinkRow key={i.id} href={`/platform/billing/${i.id}`} label={`Invoice ${i.number}`} canEdit={canManage}>
                    <td><strong>{i.number}</strong>{i.payment_ref && <div className={styles.muted}>Ref {i.payment_ref}</div>}</td>
                    <td>{i.organization_name}</td>
                    <td>{INVOICE_KIND_LABEL[i.kind] ?? i.kind}</td>
                    <td className={styles.muted}>{i.period_start ? `${i.period_start} → ${i.period_end}` : 'One-time'}</td>
                    <td><strong>{inr(i.total)}</strong><div className={styles.muted}>GST {inr(i.gst_amount)}</div></td>
                    <td>{i.amount_paid > 0 ? inr(i.amount_paid) : <span className={styles.muted}>—</span>}</td>
                    <td className={overdue ? '' : styles.muted} style={overdue ? { color: 'var(--mx-danger)', fontWeight: 700 } : undefined}>{i.due_date || '—'}{overdue ? ' · overdue' : ''}</td>
                    <td><span className={`${styles.badge} ${STATUS_BADGE[i.status]}`}>{INVOICE_STATUS_LABEL[i.status]}</span></td>
                  </LinkRow>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function GenerateForm({ orgs, month, busy, onSubmit }: { orgs: OrgOption[]; month: string; busy: boolean; onSubmit: (body: { month: string; organizationId: string }) => void }) {
  const [form, setForm] = useState({ month, organizationId: '' });
  return (
    <form className={`${styles.card} ${styles.form}`} onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(form); }} noValidate>
      <div className={`${styles.notice} ${styles.fieldWide}`}>
        Drafts one subscription invoice per organization for the month: agreed price, users above the agreed number, priced extra modules and any recurring customization fee the client agreed to. One-time customization fees are never included. An organization already invoiced for the month is skipped. Drafts are reviewed, then issued.
      </div>
      <div className={styles.field}>
        <label htmlFor="g-month">Month</label>
        <input id="g-month" type="month" value={form.month} onChange={(e) => setForm((f) => ({ ...f, month: e.target.value }))} />
      </div>
      <div className={styles.field}>
        <label htmlFor="g-org">Organizations</label>
        <Select searchable id="g-org" value={form.organizationId} onChange={(e: { target: { value: string } }) => setForm((f) => ({ ...f, organizationId: e.target.value }))}>
          <option value="">Every active organization</option>
          {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </Select>
      </div>
      <div className={styles.actions}><button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Generating…' : 'Generate drafts'}</button></div>
    </form>
  );
}

function NewInvoiceForm({
  orgs,
  bounds,
  defaultGstRate,
  busy,
  onSubmit
}: {
  orgs: OrgOption[];
  bounds: { start: string; end: string; due: string };
  defaultGstRate: number;
  busy: boolean;
  onSubmit: (body: Record<string, unknown>) => void;
}) {
  const [form, setForm] = useState({ organizationId: orgs[0]?.id || '', kind: 'other' as InvoiceKind, periodStart: '', periodEnd: '', dueDate: bounds.due, gstRate: String(defaultGstRate), discount: '0', notes: '' });
  const [lines, setLines] = useState<LineRow[]>([{ description: '', quantity: '1', unitPrice: '' }]);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const subtotal = lines.reduce((n, l) => n + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0);
  const taxable = Math.max(0, subtotal - (Number(form.discount) || 0));
  const gst = Math.round(taxable * (Number(form.gstRate) || 0)) / 100;
  const needsPeriod = form.kind === 'subscription';
  return (
    <form
      className={`${styles.card} ${styles.form}`}
      noValidate
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        const org = orgs.find((o) => o.id === form.organizationId);
        onSubmit({ ...form, periodStart: form.periodStart || (needsPeriod ? bounds.start : ''), periodEnd: form.periodEnd || (needsPeriod ? bounds.end : ''), planId: form.kind === 'subscription' ? org?.plan || '' : '', lines });
      }}
    >
      <div className={styles.field}>
        <label htmlFor="i-org">Organization</label>
        <Select searchable id="i-org" value={form.organizationId} onChange={set('organizationId')}>
          {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </Select>
      </div>
      <div className={styles.field}>
        <label htmlFor="i-kind">Type</label>
        <Select id="i-kind" value={form.kind} onChange={set('kind')}>
          {INVOICE_KINDS.filter((k) => k !== 'customization').map((k) => <option key={k} value={k}>{INVOICE_KIND_LABEL[k]}</option>)}
        </Select>
        <span className={styles.hint}>Customization invoices are raised from the customization request.</span>
      </div>
      <div className={styles.field}>
        <label htmlFor="i-start">Period from {needsPeriod ? '' : '(optional)'}</label>
        <Input id="i-start" type="date" value={form.periodStart || (needsPeriod ? bounds.start : '')} onChange={set('periodStart')} />
      </div>
      <div className={styles.field}>
        <label htmlFor="i-end">Period to {needsPeriod ? '' : '(optional)'}</label>
        <Input id="i-end" type="date" value={form.periodEnd || (needsPeriod ? bounds.end : '')} onChange={set('periodEnd')} />
      </div>
      <div className={`${styles.field} ${styles.fieldWide}`}>
        <label>Lines</label>
        <table className={`${styles.table} ${styles.lineTable}`}>
          <thead><tr><th>Description</th><th style={{ width: 90 }}>Qty</th><th style={{ width: 140 }}>Price (₹)</th><th style={{ width: 120 }}>Amount</th><th /></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td><input aria-label="Description" value={l.description} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} /></td>
                <td><input aria-label="Quantity" inputMode="decimal" value={l.quantity} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} /></td>
                <td><input aria-label="Unit price" inputMode="decimal" value={l.unitPrice} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, unitPrice: e.target.value } : x)))} /></td>
                <td>{inr((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0))}</td>
                <td>{lines.length > 1 && <button type="button" className={styles.linkBtn} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div><button type="button" className={styles.secondary} onClick={() => setLines([...lines, { description: '', quantity: '1', unitPrice: '' }])}>+ Line</button></div>
      </div>
      <div className={styles.field}><label htmlFor="i-disc">Discount (₹)</label><input id="i-disc" inputMode="decimal" value={form.discount} onChange={set('discount')} /></div>
      <div className={styles.field}><label htmlFor="i-gst">GST %</label><input id="i-gst" inputMode="decimal" value={form.gstRate} onChange={set('gstRate')} /></div>
      <div className={styles.field}><label htmlFor="i-due">Due date</label><Input id="i-due" type="date" value={form.dueDate} onChange={set('dueDate')} /></div>
      <div className={styles.field}><span className={styles.hint} style={{ marginTop: 26 }}>Taxable {inr(taxable)} · GST {inr(gst)} · Total <strong>{inr(taxable + gst)}</strong></span></div>
      <div className={`${styles.field} ${styles.fieldWide}`}><label htmlFor="i-notes">Notes</label><input id="i-notes" value={form.notes} onChange={set('notes')} /></div>
      <div className={styles.actions}><button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create draft invoice'}</button></div>
    </form>
  );
}
