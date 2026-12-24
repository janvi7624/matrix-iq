'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import Select from '@/components/ui/Select';
import { GST_STATES } from '@/lib/platform/gst';
import styles from './platform.module.css';

// Seller details printed on every new invoice. Issued invoices keep the
// details they were created with.
export default function GstSettingsForm({ initial, updated }: { initial: Record<'sellerName' | 'sellerGstin' | 'sellerStateCode' | 'sellerAddress' | 'sacCode' | 'defaultRate' | 'paymentInstructions', string>; updated: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const response = await fetch('/api/platform/gst', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) return setError(data?.error || 'Could not save.');
    setOpen(false);
    router.refresh();
  }

  return (
    <section className={styles.card}>
      <div style={{ padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <strong>GST settings</strong>
          <div className={styles.muted} style={{ fontSize: 13 }}>
            {initial.sellerGstin ? `${initial.sellerName} · GSTIN ${initial.sellerGstin} · default ${initial.defaultRate}%` : 'Seller GSTIN not set — invoices carry no GST.'}
            {updated ? ` · changed ${updated}` : ''}
          </div>
        </div>
        <button type="button" className={styles.secondary} onClick={() => setOpen((v) => !v)}>{open ? 'Close' : 'Edit'}</button>
      </div>
      {open && (
        <form className={styles.form} style={{ padding: '0 20px 20px' }} onSubmit={save} noValidate>
          {error && <div className={`${styles.error} ${styles.fieldWide}`}>{error}</div>}
          <div className={styles.field}><label htmlFor="g-name">Seller legal name</label><input id="g-name" value={form.sellerName} onChange={set('sellerName')} /></div>
          <div className={styles.field}><label htmlFor="g-gstin">Seller GSTIN</label><input id="g-gstin" value={form.sellerGstin} onChange={set('sellerGstin')} maxLength={15} placeholder="27ABCDE1234F1Z5" /></div>
          <div className={styles.field}>
            <label htmlFor="g-state">State (from the GSTIN when set)</label>
            <Select searchable id="g-state" value={form.sellerStateCode} onChange={set('sellerStateCode')}>
              <option value="">—</option>
              {Object.entries(GST_STATES).map(([code, name]) => <option key={code} value={code}>{code} — {name}</option>)}
            </Select>
          </div>
          <div className={styles.field}><label htmlFor="g-sac">SAC code</label><input id="g-sac" value={form.sacCode} onChange={set('sacCode')} maxLength={8} /></div>
          <div className={styles.field}><label htmlFor="g-rate">Default GST %</label><input id="g-rate" inputMode="decimal" value={form.defaultRate} onChange={set('defaultRate')} /></div>
          <div className={`${styles.field} ${styles.fieldWide}`}><label htmlFor="g-addr">Seller address</label><textarea id="g-addr" rows={3} value={form.sellerAddress} onChange={set('sellerAddress')} /></div>
          <div className={`${styles.field} ${styles.fieldWide}`}>
            <label htmlFor="g-pay">How to pay (bank account, IFSC, UPI ID — printed on invoices)</label>
            <textarea id="g-pay" rows={4} value={form.paymentInstructions} onChange={set('paymentInstructions')} />
          </div>
          <div className={`${styles.hint} ${styles.fieldWide}`}>
            Same state as the client → CGST + SGST (half each); another state → IGST. A client with no GSTIN on its organization details is treated as same-state, and its invoice says so.
          </div>
          <div className={styles.actions}><button type="submit" className={styles.primary} disabled={busy}>{busy ? 'Saving…' : 'Save GST settings'}</button></div>
        </form>
      )}
    </section>
  );
}
