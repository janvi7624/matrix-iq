import { notFound, redirect } from 'next/navigation';
import { FileText } from 'lucide-react';
import { isUuid } from '@/lib/db';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { findQuote, QUOTE_STATUS_LABEL } from '@/lib/platform/subscriptionStore';
import { getGstSettings } from '@/lib/platform/billing';
import { storageText } from '@/lib/platform/modulePricing';
import { isModuleQuote } from '@/lib/platform/moduleQuote';
import { formatRupees, priceToJson } from '@/lib/platform/subscriptionPricing';
import PlanQuoteBreakdown from '@/components/platform/PlanQuoteBreakdown';
import PriceSummary from '@/components/pricing/PriceSummary';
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
  const modules = isModuleQuote(quote.breakdown) ? quote.breakdown : null;
  const old = isModuleQuote(quote.breakdown) ? null : priceToJson(quote.breakdown);
  const bill = modules?.bill;
  const picked = bill ? [...bill.modules, ...bill.admin.modules] : [];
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
            <strong>{old ? 'Earlier price list' : `${picked.length.toLocaleString('en-IN')} modules`}</strong>
            <div className={styles.muted}>{quote.employees.toLocaleString('en-IN')} users{bill ? ` · ${storageText(bill)}` : ''} · billed {quote.cycle}</div>
            <div className={styles.muted}>Valid until {quote.valid_until ?? '—'}</div>
          </div>
        </div>
        {bill && (
          <table className={styles.table}>
            <thead><tr><th>Department</th><th>Module</th><th className={styles.num}>Price / month</th></tr></thead>
            <tbody>
              {picked.map((m) => (
                <tr key={m.key}>
                  <td className={styles.muted}>{m.department}</td>
                  <td><strong>{m.name}</strong></td>
                  <td className={styles.num}>{m.price === null ? (bill.admin.mode === 'free' ? 'FREE' : 'In the fee') : m.price ? formatRupees(m.price) : 'Free'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className={styles.quoteBox}>
          {modules && <div style={{ width: '100%', maxWidth: 520 }}><PriceSummary bill={modules.bill} quote={modules} title="Price" listModules={false} /></div>}
          {old && <PlanQuoteBreakdown price={old} />}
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
