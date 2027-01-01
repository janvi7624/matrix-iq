import { notFound } from 'next/navigation';
import AppShell from '@/components/AppShell';
import AccessDenied from '@/components/AccessDenied';
import BillingPrintButton from '@/components/BillingPrintButton';
import { isUuid } from '@/lib/db';
import { orgBillingAccess } from '@/lib/orgBillingAccess';
import { loadClientReceipt } from '@/lib/platform/clientBilling';
import { PAYMENT_METHOD_LABEL, PAYMENT_REFERENCE_LABEL } from '@/lib/platform/invoiceRules';
import s from '@/components/billingSettings.module.css';
import PageBackButton from '@/components/ui/PageBackButton';

// A payment receipt of this organization — only for a verified payment
// (docs/enterprise-saas-audit.md §16). Another organization's id is not found.

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default async function ClientReceiptPage({ params }: { params: Promise<{ paymentId: string }> }) {
  const access = await orgBillingAccess();
  if ('denied' in access) return <AccessDenied title="MatrixIQ Subscription is restricted" message="Only your organization's top admin can view its invoices and receipts." />;
  const { paymentId } = await params;
  const data = isUuid(paymentId) ? await loadClientReceipt(access.orgId, paymentId) : null;
  if (!data) notFound();
  const { payment, invoice } = data;
  return (
    <AppShell title={`Receipt ${payment.receipt_number}`} subtitle={`Payment against invoice ${invoice.number}`}>
      <div className={s.page}>
        <div className={`${s.actions} ${s.noPrint}`}>
          <PageBackButton fallbackRoute={`/settings/billing/${invoice.id}`} label={`Back to invoice ${invoice.number}`} />
          <BillingPrintButton />
        </div>
        <article className={s.doc}>
          <div className={s.docHead}>
            <div className={s.party}><strong>{invoice.seller?.name || 'NANTA TECH'}</strong>{invoice.seller?.address ? `\n${invoice.seller.address}` : ''}{invoice.seller?.gstin ? `\nGSTIN ${invoice.seller.gstin}` : ''}</div>
            <div style={{ textAlign: 'right' }}>
              <h2 style={{ margin: 0 }}>PAYMENT RECEIPT</h2>
              <div><strong>{payment.receipt_number}</strong></div>
              {payment.verified_on && <div className={s.muted}>Verified {payment.verified_on}</div>}
            </div>
          </div>
          <p>
            Received with thanks from <strong>{invoice.buyer?.name || '—'}</strong> the sum of <strong>{inr(payment.amount)}</strong> against invoice <strong>{invoice.number}</strong>.
          </p>
          <table className={s.table}>
            <tbody>
              <tr><th>Paid on</th><td>{payment.paid_on}</td></tr>
              <tr><th>Method</th><td>{PAYMENT_METHOD_LABEL[payment.method]}</td></tr>
              {payment.reference && <tr><th>{PAYMENT_REFERENCE_LABEL[payment.method]}</th><td>{payment.reference}</td></tr>}
              <tr><th>Invoice total</th><td>{inr(invoice.total)}</td></tr>
              <tr><th>Paid to date</th><td>{inr(invoice.amount_paid)}</td></tr>
              <tr><th>Balance</th><td>{inr(Math.max(0, invoice.total - invoice.amount_paid))}</td></tr>
            </tbody>
          </table>
        </article>
      </div>
    </AppShell>
  );
}
