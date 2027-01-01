import Link from '@/components/ui/AppLink';
import AppShell from '@/components/AppShell';
import AccessDenied from '@/components/AccessDenied';
import { orgBillingAccess } from '@/lib/orgBillingAccess';
import { loadClientBilling } from '@/lib/platform/clientBilling';
import { INVOICE_KIND_LABEL, INVOICE_STATUS_LABEL, PAYMENT_METHOD_LABEL } from '@/lib/platform/invoiceRules';
import { istDate } from '@/lib/dailyReportTime';
import calcStyles from '@/components/calculator.module.css';
import s from '@/components/billingSettings.module.css';

// Administration › MatrixIQ Subscription (docs/enterprise-saas-audit.md §16): this
// organization's invoices from NANTA TECH and the receipts for its payments.
// Read-only; Super Admin only. Payments are made offline (bank transfer, UPI,
// cheque) and recorded by NANTA TECH, which verifies them and issues receipts.

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default async function BillingSettingsPage() {
  const access = await orgBillingAccess();
  if ('denied' in access) return <AccessDenied title="MatrixIQ Subscription is restricted" message="Only your organization's top admin can view its invoices and receipts." />;
  const { invoices, payments } = await loadClientBilling(access.orgId);
  const today = istDate(new Date());
  const open = invoices.filter((i) => i.status === 'issued' || i.status === 'partially_paid');
  const outstanding = open.reduce((n, i) => n + Math.max(0, i.total - i.amount_paid), 0);
  const overdue = open.filter((i) => i.due_date && i.due_date < today);
  const receipts = payments.filter((p) => p.status === 'verified');
  return (
    <AppShell title="MatrixIQ Subscription" subtitle="Administration › your invoices from NANTA TECH and the receipts for your payments.">
      <div className={s.page}>
        <div className={s.choose}>
          <span><strong>Choose your own modules</strong> Pick modules, users and storage, see the price and send us the request.</span>
          <Link href="/settings/billing/subscription" className={s.chooseBtn}>Choose modules</Link>
        </div>
        <div className={s.stats}>
          <div className={s.stat}><div className={s.statValue}>{inr(outstanding)}</div><div className={s.muted}>Outstanding</div></div>
          <div className={s.stat}><div className={s.statValue}>{overdue.length}</div><div className={s.muted}>Overdue invoices</div></div>
          <div className={s.stat}><div className={s.statValue}>{invoices.length}</div><div className={s.muted}>Invoices</div></div>
          <div className={s.stat}><div className={s.statValue}>{receipts.length}</div><div className={s.muted}>Receipts</div></div>
        </div>

        <section className={calcStyles.sectionPanel}>
          <h2 className={calcStyles.h2}>Invoices</h2>
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th>Invoice</th><th>Type</th><th>Period</th><th>Total</th><th>Paid</th><th>Due</th><th>Status</th></tr></thead>
              <tbody>
                {invoices.length === 0 && <tr><td colSpan={7} className={s.muted}>No invoices yet.</td></tr>}
                {invoices.map((i) => {
                  const late = (i.status === 'issued' || i.status === 'partially_paid') && i.due_date && i.due_date < today;
                  return (
                    <tr key={i.id}>
                      <td><Link href={`/settings/billing/${i.id}`}><strong>{i.number}</strong></Link></td>
                      <td>{INVOICE_KIND_LABEL[i.kind] ?? i.kind}</td>
                      <td className={s.muted}>{i.period_start ? `${i.period_start} → ${i.period_end}` : 'One-time'}</td>
                      <td><strong>{inr(i.total)}</strong><div className={s.muted}>incl. GST {inr(i.gst_amount)}</div></td>
                      <td>{i.amount_paid > 0 ? inr(i.amount_paid) : <span className={s.muted}>—</span>}</td>
                      <td>{i.due_date || '—'}{late && <div><span className={`${s.chip} ${s.bad}`}>Overdue</span></div>}</td>
                      <td><span className={`${s.chip} ${i.status === 'paid' ? s.ok : i.status === 'void' ? '' : s.warn}`}>{INVOICE_STATUS_LABEL[i.status]}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className={calcStyles.sectionPanel}>
          <h2 className={calcStyles.h2}>Payments & receipts</h2>
          <p className={s.muted}>A payment you made shows here once NANTA TECH records it; the receipt is issued when it is verified.</p>
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th>Invoice</th><th>Amount</th><th>Method</th><th>Reference</th><th>Paid on</th><th>Receipt</th></tr></thead>
              <tbody>
                {payments.length === 0 && <tr><td colSpan={6} className={s.muted}>No payments recorded yet.</td></tr>}
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td>{p.invoice_number}</td>
                    <td><strong>{inr(p.amount)}</strong></td>
                    <td>{PAYMENT_METHOD_LABEL[p.method]}</td>
                    <td>{p.reference || '—'}</td>
                    <td>{p.paid_on}</td>
                    <td>{p.receipt_number ? <Link href={`/settings/billing/receipts/${p.id}`}>{p.receipt_number}</Link> : <span className={`${s.chip} ${s.warn}`}>Being verified</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
