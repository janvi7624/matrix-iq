import { formatRupees, type PriceJson } from '@/lib/platform/subscriptionPricing';
import styles from './platform.module.css';

/** The breakdown of a quotation made when MatrixIQ was sold as plans, as it was saved. */
export default function PlanQuoteBreakdown({ price }: { price: PriceJson }) {
  const r = formatRupees;
  return (
    <div className={styles.billGrid}>
      {price.lines.map((l) => (
        <FragmentRow key={l.key} label={l.description} sub={l.quantity !== 1 ? `${l.quantity} × ${r(l.unit)}` : undefined} value={r(l.amount)} />
      ))}
      {price.monthlyDiscount > 0 && <FragmentRow label="Discount" value={`−${r(price.monthlyDiscount)}`} />}
      <span className={styles.quoteTotal}>Monthly subtotal</span>
      <span className={styles.quoteTotal}>{r(price.monthlySubtotal)}</span>
      {price.cycle === 'yearly' && (
        <>
          <FragmentRow label="Annual subtotal (× 12)" value={r(price.annualSubtotal)} />
          <FragmentRow label={`Annual discount (${price.annualDiscountPct}%)`} value={`−${r(price.annualDiscount)}`} />
        </>
      )}
      {price.oneTimeLines.map((l) => <FragmentRow key={l.key} label={`${l.description} (one-time)`} value={r(l.amount)} />)}
      <FragmentRow label="Taxable" value={r(price.due.taxable)} />
      <FragmentRow label={`GST (${price.gstRate}%)`} value={r(price.due.gst)} />
      <span className={styles.quoteTotal}>{price.cycle === 'yearly' ? 'Total for the first year' : 'Total for the first month'}</span>
      <span className={styles.quoteTotal}>{r(price.due.total)}</span>
      <span className={styles.muted}>Then per {price.cycle === 'yearly' ? 'year' : 'month'}</span>
      <span className={styles.muted}>{r(price.cycle === 'yearly' ? price.annualPayable : price.monthlyPayable)}</span>
      {price.skipped.length > 0 && <span className={styles.muted} style={{ gridColumn: '1 / -1' }}>Not charged: {price.skipped.map((s) => `${s.key} — ${s.reason}`).join('; ')}</span>}
      {price.requiresQuote && <span className={styles.negative} style={{ gridColumn: '1 / -1' }}>{price.quoteReasons.join(' ')}</span>}
    </div>
  );
}

function FragmentRow({ label, sub, value }: { label: string; sub?: string; value: string }) {
  return (
    <>
      <span>{label}{sub ? <span className={styles.muted}> · {sub}</span> : null}</span>
      <span>{value}</span>
    </>
  );
}
