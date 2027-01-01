import { notFound, redirect } from 'next/navigation';
import { isUuid } from '@/lib/db';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies } from '@/lib/platform/viewer';
import { findInvoice, findPayment } from '@/lib/platform/billing';
import { PAYMENT_METHOD_LABEL, PAYMENT_REFERENCE_LABEL } from '@/lib/platform/invoiceRules';
import PrintButton from '@/components/platform/PrintButton';
import styles from '@/components/platform/platform.module.css';
import PageBackButton from '@/components/ui/PageBackButton';

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Payment receipt — only for a verified payment.
export default async function ReceiptPage({ params }: { params: Promise<{ paymentId: string }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const { paymentId } = await params;
  const payment = isUuid(paymentId) ? await findPayment(paymentId) : null;
  if (!payment || payment.status !== 'verified' || !payment.receipt_number) notFound();
  const invoice = await findInvoice(payment.invoice_id);
  if (!invoice) notFound();
  return (
    <>
      <div className={`${styles.pageHead} ${styles.noPrint}`}>
        <div className={styles.pageHeadMain}>
          <PageBackButton fallbackRoute="/platform/billing" />
          <div>
            <p className={styles.crumb}><Link href="/platform/billing">Billing</Link> / <Link href={`/platform/billing/${invoice.id}`}>{invoice.number}</Link> / {payment.receipt_number}</p>
            <h1 className={styles.title}>Receipt {payment.receipt_number}</h1>
          </div>
        </div>
        <PrintButton />
      </div>
      <article className={styles.docSheet}>
        <div className={styles.docHead}>
          <div className={styles.docParty}><strong>{invoice.seller?.name || 'NANTA TECH'}</strong>{invoice.seller?.address ? `\n${invoice.seller.address}` : ''}{invoice.seller?.gstin ? `\nGSTIN ${invoice.seller.gstin}` : ''}</div>
          <div style={{ textAlign: 'right' }}>
            <h2 style={{ margin: 0 }}>PAYMENT RECEIPT</h2>
            <div><strong>{payment.receipt_number}</strong></div>
            <div className={styles.muted}>Verified {payment.verified_at?.slice(0, 10)}</div>
          </div>
        </div>
        <p>
          Received with thanks from <strong>{invoice.buyer?.name || invoice.organization_name}</strong> the sum of <strong>{inr(payment.amount)}</strong> against invoice <strong>{invoice.number}</strong>.
        </p>
        <dl className={styles.dl}>
          <dt>Paid on</dt><dd>{payment.paid_on}</dd>
          <dt>Method</dt><dd>{PAYMENT_METHOD_LABEL[payment.method]}</dd>
          {payment.reference && <><dt>{PAYMENT_REFERENCE_LABEL[payment.method]}</dt><dd>{payment.reference}</dd></>}
          <dt>Invoice total</dt><dd>{inr(invoice.total)}</dd>
          <dt>Paid to date</dt><dd>{inr(invoice.amount_paid)}</dd>
          <dt>Balance</dt><dd>{inr(Math.max(0, invoice.total - invoice.amount_paid))}</dd>
        </dl>
      </article>
    </>
  );
}
