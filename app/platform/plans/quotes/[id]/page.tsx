import { notFound, redirect } from 'next/navigation';
import { FileText } from 'lucide-react';
import { isUuid } from '@/lib/db';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { findQuote, QUOTE_STATUS_LABEL } from '@/lib/platform/subscriptionStore';
import { getGstSettings } from '@/lib/platform/billing';
import { priceToJson } from '@/lib/platform/subscriptionPricing';
import { QuoteBreakdown } from '@/components/platform/QuoteBuilder';
import QuoteStatusActions from '@/components/platform/QuoteStatusActions';
import BillingPrintButton from '@/components/BillingPrintButton';
import { PageHeader } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';

export const dynamic = 'force-dynamic';

// One subscription quotation: the breakdown saved with it (never re-priced), printable.
export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const { id } = await params;
  const quote = isUuid(id) ? await findQuote(id) : null;
  if (!quote) notFound();
  const gst = await getGstSettings();
  const price = priceToJson(quote.breakdown);
  return (
    <>
      <PageHeader
        back={{ href: '/platform/plans/quotes', label: 'Quotations' }}
        icon={FileText}
        title={`Quotation ${quote.number}`}
        description={`${QUOTE_STATUS_LABEL[quote.status]} · created ${new Date(quote.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} by ${quote.created_by}${quote.decided_by ? ` · ${quote.status} by ${quote.decided_by}` : ''}`}
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <QuoteStatusActions id={quote.id} status={quote.status} canEdit={platformCan(viewer, 'manageBilling')} />
            <BillingPrintButton />
          </div>
        }
      />
      <section className={styles.sectionCard} style={{ padding: 24, display: 'grid', gap: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 24, flexWrap: 'wrap' }}>
          <div>
            <div className={styles.muted}>From</div>
            <strong>{gst.sellerName}</strong>
            {gst.sellerGstin && <div className={styles.muted}>GSTIN {gst.sellerGstin}</div>}
            {gst.sellerAddress && <div className={styles.muted} style={{ whiteSpace: 'pre-line' }}>{gst.sellerAddress}</div>}
          </div>
          <div>
            <div className={styles.muted}>For</div>
            <strong>{quote.customer_name}</strong>
            {quote.organization_name && quote.organization_name !== quote.customer_name && <div className={styles.muted}>{quote.organization_name}</div>}
            {quote.customer_email && <div className={styles.muted}>{quote.customer_email}</div>}
            {quote.customer_phone && <div className={styles.muted}>{quote.customer_phone}</div>}
          </div>
          <div>
            <div className={styles.muted}>Subscription</div>
            <strong>{price.planName}</strong>
            <div className={styles.muted}>{price.employees.toLocaleString('en-IN')} employees · billed {price.cycle}</div>
            <div className={styles.muted}>Valid until {quote.valid_until ?? '—'}</div>
          </div>
        </div>
        <div className={styles.quoteBox}>
          <QuoteBreakdown price={price} />
        </div>
        {quote.notes && (
          <div>
            <div className={styles.section}>Notes</div>
            <p style={{ whiteSpace: 'pre-line', margin: '6px 0 0' }}>{quote.notes}</p>
          </div>
        )}
        <p className={styles.hint} style={{ margin: 0 }}>Prices in INR. Discounts are applied before GST. One-time charges are invoiced once with the first invoice.</p>
      </section>
    </>
  );
}
