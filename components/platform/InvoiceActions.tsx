'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import Select from '@/components/ui/Select';
import Input from '@/components/ui/Input';
import { PAYMENT_METHOD_LABEL, PAYMENT_METHODS, PAYMENT_REFERENCE_LABEL, type InvoiceStatus, type PaymentMethod, type PaymentStatus } from '@/lib/platform/invoiceRules';
import PrintButton from './PrintButton';
import styles from './platform.module.css';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { usePrompt } from '@/components/ui/PromptDialog';

// Issue / void an invoice, record an offline payment (with proof), and verify
// or reject payments recorded by someone else.

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function InvoiceActions({
  invoice,
  payments,
  today,
  canManage,
  viewerEmail,
  viewerIsOwner
}: {
  invoice: { id: string; number: string; status: InvoiceStatus; total: number; amountPaid: number };
  payments: { id: string; status: PaymentStatus; amount: number; recordedBy: string }[];
  today: string;
  canManage: boolean;
  viewerEmail: string;
  viewerIsOwner: boolean;
}) {
  const promptText = usePrompt();
  const confirm = useConfirm();
  const router = useRouter();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const pendingTotal = payments.filter((p) => p.status === 'pending').reduce((n, p) => n + p.amount, 0);
  const balance = Math.max(0, Math.round((invoice.total - invoice.amountPaid - pendingTotal) * 100) / 100);
  const [form, setForm] = useState({ amount: String(balance || ''), method: 'bank' as PaymentMethod, reference: '', paidOn: today, notes: '' });
  const [proof, setProof] = useState<File | null>(null);
  const open = invoice.status === 'issued' || invoice.status === 'partially_paid';

  async function call(url: string, init: RequestInit): Promise<boolean> {
    setBusy(true);
    setError('');
    const response = await fetch(url, init);
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(data?.error || 'Something went wrong.');
      return false;
    }
    router.refresh();
    return true;
  }
  const json = (body: unknown): RequestInit => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  async function setStatus(status: InvoiceStatus) {
    if (status === 'void' && !(await confirm({ title: `Void ${invoice.number}?`, message: "This can't be undone.", confirmLabel: 'Void invoice', danger: true }))) return;
    if (status === 'issued' && !(await confirm({ title: `Issue ${invoice.number}?`, message: "Its lines and amounts can't change after this.", confirmLabel: 'Issue invoice' }))) return;
    await call(`/api/platform/invoices/${invoice.id}`, { method: 'PATCH', ...json({ status }) });
  }

  async function recordPayment(event: FormEvent) {
    event.preventDefault();
    const data = new FormData();
    for (const [k, v] of Object.entries(form)) data.set(k, v);
    if (proof) data.set('proof', proof);
    if (await call(`/api/platform/invoices/${invoice.id}/payments`, { method: 'POST', body: data })) {
      setShowPayment(false);
      setProof(null);
    }
  }

  async function decide(paymentId: string, action: 'verify' | 'reject') {
    let reason = '';
    if (action === 'reject') {
      reason = (await promptText({ title: 'Reject payment', message: 'Why is this payment rejected?', placeholder: 'e.g. not received in the bank statement', confirmLabel: 'Reject payment', validate: (v) => (v.trim() ? null : 'Write a reason.') })) ?? '';
      if (!reason.trim()) return;
    }
    await call(`/api/platform/payments/${paymentId}`, { method: 'PATCH', ...json({ action, reason }) });
  }

  const pending = payments.filter((p) => p.status === 'pending');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16 }}>
      {error && <div className={styles.error} role="alert">{error}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {canManage && invoice.status === 'draft' && <button type="button" className={styles.primary} disabled={busy} onClick={() => setStatus('issued')}>Issue invoice</button>}
        {canManage && open && balance > 0 && <button type="button" className={styles.primary} disabled={busy} onClick={() => setShowPayment((v) => !v)}>{showPayment ? 'Close' : 'Record payment'}</button>}
        {canManage && (invoice.status === 'draft' || invoice.status === 'issued') && <button type="button" className={styles.dangerBtn} disabled={busy} onClick={() => setStatus('void')}>Void</button>}
        <PrintButton />
      </div>
      {invoice.status === 'partially_paid' && <div className={styles.notice}>Part-paid: an invoice with verified payments can’t be voided. Balance {inr(invoice.total - invoice.amountPaid)}.</div>}

      {canManage && pending.map((p) => {
        const own = p.recordedBy.toLowerCase() === viewerEmail.toLowerCase();
        return (
          <div key={p.id} className={styles.notice} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <span>{inr(p.amount)} recorded by {p.recordedBy} is waiting for verification against the bank statement.</span>
            <span style={{ display: 'flex', gap: 6 }}>
              {(!own || viewerIsOwner) ? (
                <button type="button" className={styles.primary} disabled={busy} onClick={() => decide(p.id, 'verify')}>Verify</button>
              ) : (
                <span className={styles.muted}>Someone else verifies it.</span>
              )}
              <button type="button" className={styles.secondary} disabled={busy} onClick={() => decide(p.id, 'reject')}>Reject</button>
            </span>
          </div>
        );
      })}

      {showPayment && (
        <form className={`${styles.card} ${styles.form}`} onSubmit={recordPayment} noValidate>
          <div className={styles.field}>
            <label htmlFor="p-amount">Amount (₹)</label>
            <input id="p-amount" inputMode="decimal" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} />
            <span className={styles.hint}>Still due: {inr(balance)}</span>
          </div>
          <div className={styles.field}>
            <label htmlFor="p-method">Method</label>
            <Select id="p-method" value={form.method} onChange={(e: { target: { value: string } }) => setForm((f) => ({ ...f, method: e.target.value as PaymentMethod }))}>
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABEL[m]}</option>)}
            </Select>
          </div>
          <div className={styles.field}>
            <label htmlFor="p-ref">{PAYMENT_REFERENCE_LABEL[form.method]}</label>
            <input id="p-ref" value={form.reference} onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))} maxLength={120} />
          </div>
          <div className={styles.field}>
            <label htmlFor="p-date">Paid on</label>
            <Input id="p-date" type="date" value={form.paidOn} max={today} onChange={(e) => setForm((f) => ({ ...f, paidOn: e.target.value }))} />
          </div>
          <div className={styles.field}>
            <label htmlFor="p-proof">Proof (screenshot, PDF) — optional</label>
            <input id="p-proof" type="file" accept="image/*,application/pdf" onChange={(e) => setProof(e.target.files?.[0] ?? null)} />
          </div>
          <div className={styles.field}>
            <label htmlFor="p-notes">Notes</label>
            <input id="p-notes" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
          </div>
          <div className={`${styles.hint} ${styles.fieldWide}`}>The payment is recorded as waiting for verification; the invoice changes once someone verifies it against the bank statement{viewerIsOwner ? ' (as an owner you may verify your own entry)' : ''}.</div>
          <div className={styles.actions}><button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Saving…' : 'Record payment'}</button></div>
        </form>
      )}
    </div>
  );
}
