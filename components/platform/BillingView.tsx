'use client';

import { FormEvent, useMemo, useState } from 'react';
import type { Invoice, InvoiceStatus } from '@/lib/platform/billing';
import styles from './platform.module.css';
import Select from '@/components/ui/Select';
import Dropdown from '@/components/ui/Dropdown';
import FilterBar from '@/components/ui/FilterBar';
import Input from '@/components/ui/Input';

// Billing: invoices per organization — create a draft (prefilled from the
// organization's plan price, 18% GST), issue it, mark it paid, or void it.

interface OrgOption {
  id: string;
  name: string;
  plan: string;
  planPrice: number | null;
}

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function monthBounds(today: string): { start: string; end: string; due: string } {
  const [y, m] = today.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { start: `${y}-${mm}-01`, end: `${y}-${mm}-${String(last).padStart(2, '0')}`, due: `${y}-${mm}-${String(Math.min(15, last)).padStart(2, '0')}` };
}

export default function BillingView({
  invoices,
  orgs,
  today,
  summary,
  canManage
}: {
  invoices: Invoice[];
  orgs: OrgOption[];
  today: string;
  summary: { outstanding: number; overdueCount: number; paidThisMonth: number; drafts: number };
  canManage: boolean;
}) {
  const bounds = monthBounds(today);
  const [filter, setFilter] = useState<InvoiceStatus | 'all'>('all');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ organizationId: orgs[0]?.id || '', periodStart: bounds.start, periodEnd: bounds.end, dueDate: bounds.due, amount: String(orgs[0]?.planPrice ?? ''), gstRate: '18', notes: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const shown = useMemo(() => (filter === 'all' ? invoices : invoices.filter((i) => i.status === filter)), [filter, invoices]);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    const value = e.target.value;
    setForm((f) => {
      const next = { ...f, [k]: value };
      if (k === 'organizationId') {
        const org = orgs.find((o) => o.id === value);
        if (org?.planPrice) next.amount = String(org.planPrice);
      }
      return next;
    });
  };

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const org = orgs.find((o) => o.id === form.organizationId);
    const response = await fetch('/api/platform/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, amount: Number(form.amount), gstRate: Number(form.gstRate), planId: org?.plan || '' })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(data?.error || 'Could not create the invoice.');
      return;
    }
    window.location.reload();
  }

  async function changeStatus(invoice: Invoice, status: InvoiceStatus) {
    let paymentRef = '';
    if (status === 'paid') {
      paymentRef = window.prompt(`Payment reference for ${invoice.number} (UTR / cheque no.) — optional`) ?? '';
    } else if (status === 'void' && !window.confirm(`Void ${invoice.number}? This can't be undone.`)) return;
    const response = await fetch(`/api/platform/invoices/${invoice.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, paymentRef })
    });
    if (response.ok) window.location.reload();
    else {
      const data = await response.json().catch(() => ({}));
      window.alert(data?.error || 'Could not update the invoice.');
    }
  }

  const gstPreview = Math.round((Number(form.amount) || 0) * (Number(form.gstRate) || 0)) / 100;

  return (
    <>
      <div className={styles.stats}>
        <div className={styles.stat}><div className={styles.statValue}>{inr(summary.outstanding)}</div><div className={styles.statLabel}>Outstanding (issued, unpaid)</div></div>
        <div className={styles.stat}><div className={styles.statValue}>{summary.overdueCount}</div><div className={styles.statLabel}>Overdue invoices</div></div>
        <div className={styles.stat}><div className={styles.statValue}>{inr(summary.paidThisMonth)}</div><div className={styles.statLabel}>Collected this month</div></div>
        <div className={styles.stat}><div className={styles.statValue}>{summary.drafts}</div><div className={styles.statLabel}>Drafts</div></div>
      </div>

      {canManage && (
        <div>
          <button type="button" className={styles.primary} onClick={() => setShowForm((v) => !v)}>{showForm ? 'Close' : '+ New invoice'}</button>
        </div>
      )}

      {showForm && (
        <form className={`${styles.card} ${styles.form}`} onSubmit={create} noValidate>
          {error && <div className={styles.error}>{error}</div>}
          <div className={styles.field}>
            <label htmlFor="i-org">Organization</label>
            <Select searchable id="i-org" value={form.organizationId} onChange={set('organizationId')}>
              {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}{o.plan ? ` (${o.plan})` : ''}</option>)}
            </Select>
          </div>
          <div className={styles.field}>
            <label htmlFor="i-amount">Amount (₹, before GST)</label>
            <input id="i-amount" inputMode="decimal" value={form.amount} onChange={set('amount')} />
            <span className={styles.hint}>GST {inr(gstPreview)} · Total {inr((Number(form.amount) || 0) + gstPreview)}</span>
          </div>
          <div className={styles.field}>
            <label htmlFor="i-start">Period from</label>
            <Input id="i-start" type="date" value={form.periodStart} onChange={set('periodStart')} />
          </div>
          <div className={styles.field}>
            <label htmlFor="i-end">Period to</label>
            <Input id="i-end" type="date" value={form.periodEnd} onChange={set('periodEnd')} />
          </div>
          <div className={styles.field}>
            <label htmlFor="i-due">Due date</label>
            <Input id="i-due" type="date" value={form.dueDate} onChange={set('dueDate')} />
          </div>
          <div className={styles.field}>
            <label htmlFor="i-gst">GST %</label>
            <input id="i-gst" inputMode="decimal" value={form.gstRate} onChange={set('gstRate')} />
          </div>
          <div className={`${styles.field} ${styles.fieldWide}`}>
            <label htmlFor="i-notes">Notes</label>
            <input id="i-notes" value={form.notes} onChange={set('notes')} />
          </div>
          <div className={styles.actions}>
            <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create draft invoice'}</button>
          </div>
        </form>
      )}

      <section className={styles.card}>
        <FilterBar>
          <Dropdown
            value={filter}
            onChange={(v) => setFilter((v || 'all') as InvoiceStatus | 'all')}
            clearable={false}
            label="Status"
            ariaLabel="Filter invoices by status"
            options={(['all', 'draft', 'issued', 'paid', 'void'] as const).map((s) => ({
              value: s,
              label: s === 'all' ? 'All invoices' : s[0].toUpperCase() + s.slice(1),
              count: s === 'all' ? invoices.length : invoices.filter((i) => i.status === s).length
            }))}
          />
        </FilterBar>
        <table className={styles.table}>
          <thead><tr><th>Invoice</th><th>Organization</th><th>Period</th><th>Amount</th><th>GST</th><th>Total</th><th>Due</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={9} className={styles.muted}>No invoices.</td></tr>}
            {shown.map((i) => {
              const overdue = i.status === 'issued' && i.due_date && i.due_date < today;
              return (
                <tr key={i.id}>
                  <td><strong>{i.number}</strong>{i.payment_ref && <div className={styles.muted}>Ref {i.payment_ref}</div>}</td>
                  <td>{i.organization_name}</td>
                  <td className={styles.muted}>{i.period_start} → {i.period_end}</td>
                  <td>{inr(i.amount)}</td>
                  <td className={styles.muted}>{inr(i.gst_amount)} ({i.gst_rate}%)</td>
                  <td><strong>{inr(i.total)}</strong></td>
                  <td className={overdue ? '' : styles.muted} style={overdue ? { color: 'var(--mx-danger)', fontWeight: 700 } : undefined}>{i.due_date || '—'}{overdue ? ' · overdue' : ''}</td>
                  <td><span className={`${styles.badge} ${i.status === 'paid' ? styles.badge_active : i.status === 'issued' ? styles.badge_trial : i.status === 'void' ? styles.badge_cancelled : ''}`}>{i.status}</span></td>
                  <td>
                    {canManage && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {i.status === 'draft' && <button type="button" className={styles.secondary} onClick={() => changeStatus(i, 'issued')}>Issue</button>}
                        {i.status === 'issued' && <button type="button" className={styles.primary} onClick={() => changeStatus(i, 'paid')}>Mark paid</button>}
                        {(i.status === 'draft' || i.status === 'issued') && <button type="button" className={styles.secondary} onClick={() => changeStatus(i, 'void')}>Void</button>}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
