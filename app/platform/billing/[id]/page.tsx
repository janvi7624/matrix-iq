import { notFound, redirect } from 'next/navigation';
import { isUuid } from '@/lib/db';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { findInvoice, listInvoiceLines, listPayments } from '@/lib/platform/billing';
import { GST_STATES } from '@/lib/platform/gst';
import { INVOICE_KIND_LABEL, INVOICE_STATUS_LABEL, PAYMENT_METHOD_LABEL } from '@/lib/platform/invoiceRules';
import { istDate } from '@/lib/dailyReportTime';
import InvoiceActions from '@/components/platform/InvoiceActions';
import styles from '@/components/platform/platform.module.css';
import PageBackButton from '@/components/ui/PageBackButton';

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function Party({ title, p }: { title: string; p: { name?: string; gstin?: string; stateCode?: string; address?: string } }) {
  return (
    <div className={styles.docParty}>
      <div className={styles.muted} style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase' }}>{title}</div>
      <strong>{p.name || '—'}</strong>
      {p.address ? `\n${p.address}` : ''}
      {p.gstin ? `\nGSTIN ${p.gstin}` : '\nGSTIN not registered'}
      {p.stateCode ? `\nState ${p.stateCode} — ${GST_STATES[p.stateCode] ?? ''}` : ''}
    </div>
  );
}

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const { id } = await params;
  const invoice = isUuid(id) ? await findInvoice(id) : null;
  if (!invoice) notFound();
  const [lines, payments] = await Promise.all([listInvoiceLines(id), listPayments({ invoiceId: id })]);
  const subtotal = lines.reduce((n, l) => n + l.amount, 0);
  const split = invoice.cgst_amount + invoice.sgst_amount + invoice.igst_amount > 0;
  const placeAssumed = !invoice.buyer?.stateCode && invoice.gst_amount > 0;
  return (
    <>
      <div className={`${styles.pageHead} ${styles.noPrint}`}>
        <div className={styles.pageHeadMain}>
          <PageBackButton fallbackRoute="/platform/billing" />
          <div>
            <p className={styles.crumb}><Link href="/platform/billing">Billing</Link> / {invoice.number}</p>
            <h1 className={styles.title}>{invoice.number}</h1>
            <p className={styles.sub}>{INVOICE_KIND_LABEL[invoice.kind] ?? invoice.kind} invoice · {INVOICE_STATUS_LABEL[invoice.status]} · {invoice.organization_name}</p>
          </div>
        </div>
      </div>
      <div className={styles.noPrint}>
        <InvoiceActions
          invoice={{ id: invoice.id, number: invoice.number, status: invoice.status, total: invoice.total, amountPaid: invoice.amount_paid }}
          payments={payments.map((p) => ({ id: p.id, status: p.status, amount: p.amount, recordedBy: p.recorded_by }))}
          today={istDate(new Date())}
          canManage={platformCan(viewer, 'manageBilling')}
          viewerEmail={viewer.email}
          viewerIsOwner={viewer.role === 'owner'}
        />
      </div>

      <article className={styles.docSheet}>
        <div className={styles.docHead}>
          <Party title="From" p={invoice.seller} />
          <div style={{ textAlign: 'right' }}>
            <h2 style={{ margin: 0 }}>{invoice.status === 'draft' ? 'DRAFT ' : ''}{invoice.gst_amount > 0 ? 'TAX INVOICE' : 'INVOICE'}</h2>
            <div><strong>{invoice.number}</strong></div>
            <div className={styles.muted}>Date {invoice.invoice_date || invoice.created_at.slice(0, 10)}</div>
            {invoice.due_date && <div className={styles.muted}>Due {invoice.due_date}</div>}
            {invoice.period_start && <div className={styles.muted}>Period {invoice.period_start} → {invoice.period_end}</div>}
          </div>
        </div>
        <div className={styles.docHead}>
          <Party title="Bill to" p={invoice.buyer} />
          <div className={styles.docParty} style={{ textAlign: 'right' }}>
            {invoice.buyer?.stateCode ? `Place of supply: ${invoice.buyer.stateCode} — ${GST_STATES[invoice.buyer.stateCode] ?? ''}` : 'Place of supply: not set'}
            {placeAssumed ? '\n(treated as same state — add the client’s GSTIN)' : ''}
          </div>
        </div>
        <table className={styles.table}>
          <thead><tr><th>#</th><th>Description</th>{invoice.seller?.sac ? <th>SAC</th> : null}<th>Qty</th><th>Rate</th><th>Amount</th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.id}>
                <td>{i + 1}</td>
                <td>{l.description}<div className={styles.muted} style={{ fontSize: 12 }}>{l.recurring ? 'Monthly' : 'One-time'}</div></td>
                {invoice.seller?.sac ? <td>{invoice.seller.sac}</td> : null}
                <td>{l.quantity}</td>
                <td>{inr(l.unitPrice)}</td>
                <td>{inr(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ marginLeft: 'auto', maxWidth: 360, marginTop: 16 }}>
          <div className={styles.moneyRow}><span>Subtotal</span><span>{inr(subtotal)}</span></div>
          {invoice.discount > 0 && <div className={styles.moneyRow}><span>Discount</span><span>− {inr(invoice.discount)}</span></div>}
          <div className={styles.moneyRow}><span>Taxable value</span><span>{inr(invoice.amount)}</span></div>
          {split && invoice.igst_amount > 0 && <div className={styles.moneyRow}><span>IGST {invoice.gst_rate}%</span><span>{inr(invoice.igst_amount)}</span></div>}
          {split && invoice.cgst_amount > 0 && <div className={styles.moneyRow}><span>CGST {invoice.gst_rate / 2}%</span><span>{inr(invoice.cgst_amount)}</span></div>}
          {split && invoice.sgst_amount > 0 && <div className={styles.moneyRow}><span>SGST {invoice.gst_rate / 2}%</span><span>{inr(invoice.sgst_amount)}</span></div>}
          {!split && invoice.gst_amount > 0 && <div className={styles.moneyRow}><span>GST {invoice.gst_rate}%</span><span>{inr(invoice.gst_amount)}</span></div>}
          <div className={`${styles.moneyRow} ${styles.moneyTotal}`}><span>Total</span><span>{inr(invoice.total)}</span></div>
          {invoice.amount_paid > 0 && <div className={styles.moneyRow}><span>Paid</span><span>{inr(invoice.amount_paid)}</span></div>}
          {invoice.amount_paid > 0 && <div className={styles.moneyRow}><strong>Balance due</strong><strong>{inr(Math.max(0, invoice.total - invoice.amount_paid))}</strong></div>}
        </div>
        {invoice.notes && <p className={styles.preWrap} style={{ marginTop: 24 }}>{invoice.notes}</p>}
        {invoice.seller?.paymentInstructions && (
          <div style={{ marginTop: 24 }}>
            <strong>How to pay</strong>
            <div className={styles.preWrap}>{invoice.seller.paymentInstructions}</div>
          </div>
        )}
      </article>

      <section className={`${styles.card} ${styles.noPrint}`}>
        <div style={{ padding: '14px 20px' }}><strong>Payments</strong></div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Amount</th><th>Method</th><th>Reference</th><th>Paid on</th><th>Status</th><th>Recorded</th><th>Receipt</th></tr></thead>
            <tbody>
              {payments.length === 0 && <tr><td colSpan={7} className={styles.muted}>No payments recorded.</td></tr>}
              {payments.map((p) => (
                <tr key={p.id}>
                  <td><strong>{inr(p.amount)}</strong></td>
                  <td>{PAYMENT_METHOD_LABEL[p.method]}</td>
                  <td>{p.reference || '—'}{p.proof && <div><a href={`/api/platform/payments/${p.id}/proof`} target="_blank" rel="noreferrer">Proof: {p.proof.name}</a></div>}</td>
                  <td>{p.paid_on}</td>
                  <td>
                    {p.status === 'verified' ? 'Verified' : p.status === 'rejected' ? 'Rejected' : 'Waiting for verification'}
                    {p.verified_by && <div className={styles.muted}>{p.verified_by}</div>}
                    {p.rejected_reason && <div className={styles.muted}>{p.rejected_reason}</div>}
                  </td>
                  <td className={styles.muted}>{p.recorded_by}<div>{p.recorded_at.slice(0, 10)}</div></td>
                  <td>{p.receipt_number ? <Link href={`/platform/billing/receipts/${p.id}`}>{p.receipt_number}</Link> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
