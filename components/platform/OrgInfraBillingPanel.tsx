'use client';

import { FormEvent, useEffect, useState } from 'react';
import Select from '@/components/ui/Select';
import {
  BILL_COMPONENT_LABEL,
  BILL_COMPONENTS,
  INFRA_BILLING_MODE_HELP,
  INFRA_BILLING_MODE_LABEL,
  INFRA_BILLING_MODES,
  type ComponentTotals,
  type InfraBilling,
  type InfraBillingMode
} from '@/lib/platform/infraBillingRules';
import type { InvoiceLine } from '@/lib/platform/invoiceRules';
import styles from './platform.module.css';

// Platform → Organization → Overview → Infrastructure billing and the monthly
// bill (docs/enterprise-saas-audit.md §16): how this organization's
// infrastructure is charged, and what next month's invoices would contain,
// split into the brief's components. Nothing here issues an invoice — drafts
// are made from Billing › Generate monthly invoices.

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface Preview {
  subscription: { lines: InvoiceLine[]; breakdown: ComponentTotals & { total: number }; notBilled?: { key: string; name: string; reason: string }[] };
  separate: { lines: InvoiceLine[]; breakdown: ComponentTotals & { total: number } };
  infrastructureIncluded: boolean;
  problem: string | null;
}

const toForm = (b: InfraBilling) => ({
  mode: b.mode as InfraBillingMode,
  monthlyAmount: b.monthlyAmount ? String(b.monthlyAmount) : '',
  includedDbGb: b.includedDbGb ? String(b.includedDbGb) : '',
  dbRatePerGb: b.dbRatePerGb ? String(b.dbRatePerGb) : '',
  includedFileGb: b.includedFileGb ? String(b.includedFileGb) : '',
  fileRatePerGb: b.fileRatePerGb ? String(b.fileRatePerGb) : '',
  maintenanceMonthly: b.maintenanceMonthly ? String(b.maintenanceMonthly) : '',
  description: b.description
});

function Breakdown({ title, part }: { title: string; part: Preview['subscription'] }) {
  return (
    <div>
      <strong style={{ fontSize: 14 }}>{title}</strong>
      <table className={styles.table} style={{ marginTop: 6 }}>
        <tbody>
          {BILL_COMPONENTS.filter((c) => part.breakdown[c] > 0).map((c) => (
            <tr key={c}><td>{BILL_COMPONENT_LABEL[c]}</td><td style={{ textAlign: 'right' }}>{inr(part.breakdown[c])}</td></tr>
          ))}
          <tr><td><strong>Before GST</strong></td><td style={{ textAlign: 'right' }}><strong>{inr(part.breakdown.total)}</strong></td></tr>
        </tbody>
      </table>
      <details style={{ marginTop: 6 }}>
        <summary className={styles.muted}>{part.lines.length} line{part.lines.length === 1 ? '' : 's'}</summary>
        <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13 }}>
          {part.lines.map((l, i) => <li key={i}>{l.description} — {l.quantity} × {inr(l.unitPrice)} = {inr(l.amount)}</li>)}
        </ul>
      </details>
    </div>
  );
}

export default function OrgInfraBillingPanel({ orgId, initial, canEdit }: { orgId: string; initial: InfraBilling; canEdit: boolean }) {
  const [billing, setBilling] = useState(initial);
  const [form, setForm] = useState(() => toForm(initial));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const set = (k: keyof ReturnType<typeof toForm>) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  useEffect(() => {
    let live = true;
    fetch(`/api/platform/organizations/${orgId}/infrastructure-billing`)
      .then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) }))
      .then(({ ok, data }) => {
        if (!live) return;
        if (ok) {
          setPreview(data.preview as Preview);
          setPreviewError('');
        } else setPreviewError(String(data?.error || 'Couldn’t work out the next invoices.'));
      })
      .catch(() => live && setPreviewError('Couldn’t work out the next invoices.'));
    return () => {
      live = false;
    };
  }, [orgId, reload]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const response = await fetch(`/api/platform/organizations/${orgId}/infrastructure-billing`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, version: billing.version })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(String(data?.error || 'Something went wrong.'));
      return;
    }
    setBilling(data.billing as InfraBilling);
    setForm(toForm(data.billing as InfraBilling));
    setNotice('Saved. Applies to invoices generated from now on; invoices already drafted or issued are unchanged.');
    setReload((n) => n + 1);
  }

  const m = form.mode;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <form className={styles.form} onSubmit={save} noValidate>
        <div className={styles.field}>
          <label htmlFor="ib-mode">Infrastructure is</label>
          <Select id="ib-mode" value={m} onChange={set('mode')} disabled={!canEdit}>
            {INFRA_BILLING_MODES.map((x) => <option key={x} value={x}>{INFRA_BILLING_MODE_LABEL[x]}</option>)}
          </Select>
          <span className={styles.hint}>{INFRA_BILLING_MODE_HELP[m]}</span>
        </div>
        {m !== 'included' && (
          <div className={styles.field}>
            <label htmlFor="ib-amount">{m === 'usage' ? 'Monthly base (₹, optional)' : 'Monthly amount (₹)'}</label>
            <input id="ib-amount" inputMode="decimal" value={form.monthlyAmount} onChange={set('monthlyAmount')} disabled={!canEdit} />
          </div>
        )}
        {m === 'usage' && (
          <>
            <div className={styles.field}><label htmlFor="ib-dbgb">Database GB included</label><input id="ib-dbgb" inputMode="decimal" value={form.includedDbGb} onChange={set('includedDbGb')} disabled={!canEdit} /></div>
            <div className={styles.field}><label htmlFor="ib-dbrate">₹ per database GB above</label><input id="ib-dbrate" inputMode="decimal" value={form.dbRatePerGb} onChange={set('dbRatePerGb')} disabled={!canEdit} /></div>
            <div className={styles.field}><label htmlFor="ib-fgb">File GB included</label><input id="ib-fgb" inputMode="decimal" value={form.includedFileGb} onChange={set('includedFileGb')} disabled={!canEdit} /></div>
            <div className={styles.field}><label htmlFor="ib-frate">₹ per file GB above</label><input id="ib-frate" inputMode="decimal" value={form.fileRatePerGb} onChange={set('fileRatePerGb')} disabled={!canEdit} /></div>
          </>
        )}
        <div className={styles.field}>
          <label htmlFor="ib-maint">Maintenance per month (₹, optional)</label>
          <input id="ib-maint" inputMode="decimal" value={form.maintenanceMonthly} onChange={set('maintenanceMonthly')} disabled={!canEdit} />
        </div>
        <div className={styles.field}>
          <label htmlFor="ib-desc">Shown on the invoice as</label>
          <input id="ib-desc" value={form.description} placeholder="Dedicated infrastructure" maxLength={200} onChange={set('description')} disabled={!canEdit} />
        </div>
        {error && <div className={`${styles.error} ${styles.fieldWide}`} role="alert">{error}</div>}
        {notice && <div className={`${styles.success} ${styles.fieldWide}`} role="status">{notice}</div>}
        {canEdit && <div className={styles.actions}><button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>}
        {billing.updatedAt && <div className={`${styles.muted} ${styles.fieldWide}`}>Last changed {new Date(billing.updatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} by {billing.updatedBy}</div>}
      </form>

      <div>
        <strong>Next month’s invoices</strong>
        <p className={styles.muted} style={{ margin: '4px 0 10px' }}>What “Generate monthly invoices” would draft now, before discount and GST. A new organization’s installation is added once, to its first one. One-time development and customization fees are invoiced from their request, never here.</p>
        {previewError && <div className={styles.error} role="alert">{previewError}</div>}
        {!preview && !previewError && <div className={styles.muted}>Working it out…</div>}
        {preview?.problem && <div className={styles.notice}>{preview.problem} Monthly invoices for this organization will be refused until then.</div>}
        {preview && (
          <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
            <Breakdown title="Subscription invoice" part={preview.subscription} />
            {preview.separate.lines.length > 0 && <Breakdown title="Separate infrastructure invoice" part={preview.separate} />}
          </div>
        )}
        {preview?.infrastructureIncluded && <p className={styles.muted} style={{ marginTop: 8 }}>Infrastructure: included in the subscription.</p>}
        {!!preview?.subscription.notBilled?.length && (
          <div className={styles.notice} style={{ marginTop: 8 }}>
            Not charged this month, because the organization can’t use them right now:
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {preview.subscription.notBilled.map((n) => <li key={n.key}>{n.name}: {n.reason}.</li>)}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
