import { notFound } from 'next/navigation';
import Link from '@/components/ui/AppLink';
import AppShell from '@/components/AppShell';
import AccessDenied from '@/components/AccessDenied';
import BillingPrintButton from '@/components/BillingPrintButton';
import { isUuid } from '@/lib/db';
import { orgBillingAccess } from '@/lib/orgBillingAccess';
import { loadClientInvoice } from '@/lib/platform/clientBilling';
import { GST_STATES } from '@/lib/platform/gst';
import { INVOICE_KIND_LABEL, INVOICE_STATUS_LABEL, PAYMENT_METHOD_LABEL } from '@/lib/platform/invoiceRules';
import s from '@/components/billingSettings.module.css';
import PageBackButton from '@/components/ui/PageBackButton';

// One invoice of this organization, as issued (docs/enterprise-saas-audit.md
// §16). An id that isn't this organization's, or a draft, is not found.

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function Party({ title, p }: { title: string; p: { name?: string; gstin?: string; stateCode?: string; address?: string } }) {
  return (
    <div className={s.party}>
      <div className={s.muted} style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase' }}>{title}</div>
      <strong>{p.name || '—'}</strong>
      {p.address ? `\n${p.address}` : ''}
      {p.gstin ? `\nGSTIN ${p.gstin}` : ''}
      {p.stateCode ? `\nState ${p.stateCode} — ${GST_STATES[p.stateCode] ?? ''}` : ''}
    </div>
  );
}

export default async function ClientInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const access = await orgBillingAccess();
  if ('denied' in access) return <AccessDenied title="MatrixIQ Subscription is restricted" message="Only your organization's top admin can view its invoices and receipts." />;
  const { id } = await params;
  const data = isUuid(id) ? await loadClientInvoice(access.orgId, id) : null;
  if (!data) notFound();
  const { invoice, lines, payments } = data;
  const subtotal = lines.reduce((n, l) => n + l.amount, 0);
  const split = invoice.cgst_amount + invoice.sgst_amount + invoice.igst_amount > 0;
  return (
    <AppShell title={`Invoice ${invoice.number}`} subtitle={`${INVOICE_KIND_LABEL[invoice.kind] ?? invoice.kind} invoice · ${INVOICE_STATUS_LABEL[invoice.status]}`}>
      <div className={s.page}>
        <div className={`${s.actions} ${s.noPrint}`}>
          <PageBackButton fallbackRoute="/settings/billing" label="All invoices" />
          <BillingPrintButton />
        </div>
        <article className={s.doc}>
          <div className={s.docHead}>
            <Party title="From" p={invoice.seller} />
            <div style={{ textAlign: 'right' }}>
              <h2 style={{ margin: 0 }}>{invoice.status === 'void' ? 'VOID ' : ''}{invoice.gst_amount > 0 ? 'TAX INVOICE' : 'INVOICE'}</h2>
              <div><strong>{invoice.number}</strong></div>
              {invoice.invoice_date && <div className={s.muted}>Date {invoice.invoice_date}</div>}
              {invoice.due_date && <div className={s.muted}>Due {invoice.due_date}</div>}
              {invoice.period_start && <div className={s.muted}>Period {invoice.period_start} → {invoice.period_end}</div>}
            </div>
          </div>
          <div className={s.docHead}><Party title="Bill to" p={invoice.buyer} /></div>
          <table className={s.table}>
            <thead><tr><th>#</th><th>Description</th>{invoice.seller?.sac ? <th>SAC</th> : null}<th>Qty</th><th>Rate</th><th>Amount</th></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>{l.description}<div className={s.muted} style={{ fontSize: 12 }}>{l.recurring ? 'Monthly' : 'One-time'}</div></td>
                  {invoice.seller?.sac ? <td>{invoice.seller.sac}</td> : null}
                  <td>{l.quantity}</td>
                  <td>{inr(l.unitPrice)}</td>
                  <td>{inr(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className={s.money}>
            <div className={s.moneyRow}><span>Subtotal</span><span>{inr(subtotal)}</span></div>
            {invoice.discount > 0 && <div className={s.moneyRow}><span>Discount</span><span>− {inr(invoice.discount)}</span></div>}
            <div className={s.moneyRow}><span>Taxable value</span><span>{inr(invoice.amount)}</span></div>
            {split && invoice.igst_amount > 0 && <div className={s.moneyRow}><span>IGST {invoice.gst_rate}%</span><span>{inr(invoice.igst_amount)}</span></div>}
            {split && invoice.cgst_amount > 0 && <div className={s.moneyRow}><span>CGST {invoice.gst_rate / 2}%</span><span>{inr(invoice.cgst_amount)}</span></div>}
            {split && invoice.sgst_amount > 0 && <div className={s.moneyRow}><span>SGST {invoice.gst_rate / 2}%</span><span>{inr(invoice.sgst_amount)}</span></div>}
            {!split && invoice.gst_amount > 0 && <div className={s.moneyRow}><span>GST {invoice.gst_rate}%</span><span>{inr(invoice.gst_amount)}</span></div>}
            <div className={`${s.moneyRow} ${s.moneyTotal}`}><span>Total</span><span>{inr(invoice.total)}</span></div>
            {invoice.amount_paid > 0 && <div className={s.moneyRow}><span>Paid</span><span>{inr(invoice.amount_paid)}</span></div>}
            {invoice.status !== 'void' && <div className={s.moneyRow}><strong>Balance due</strong><strong>{inr(Math.max(0, invoice.total - invoice.amount_paid))}</strong></div>}
          </div>
          {invoice.notes && <p className={s.preWrap} style={{ marginTop: 24 }}>{invoice.notes}</p>}
          {invoice.seller?.paymentInstructions && invoice.status !== 'paid' && invoice.status !== 'void' && (
            <div style={{ marginTop: 24 }}>
              <strong>How to pay</strong>
              <div className={s.preWrap}>{invoice.seller.paymentInstructions}</div>
            </div>
          )}
        </article>

        {payments.length > 0 && (
          <section className={s.noPrint}>
            <h2 style={{ fontSize: 16 }}>Payments</h2>
            <table className={s.table}>
              <thead><tr><th>Amount</th><th>Method</th><th>Reference</th><th>Paid on</th><th>Receipt</th></tr></thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td><strong>{inr(p.amount)}</strong></td>
                    <td>{PAYMENT_METHOD_LABEL[p.method]}</td>
                    <td>{p.reference || '—'}</td>
                    <td>{p.paid_on}</td>
                    <td>{p.receipt_number ? <Link href={`/settings/billing/receipts/${p.id}`}>{p.receipt_number}</Link> : <span className={`${s.chip} ${s.warn}`}>Being verified</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>
    </AppShell>
  );
}
