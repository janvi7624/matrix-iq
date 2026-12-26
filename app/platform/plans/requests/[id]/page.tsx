import { notFound, redirect } from 'next/navigation';
import { Inbox } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { isUuid } from '@/lib/db';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { findQuoteRequest, QUOTE_REQUEST_STATUS_LABEL } from '@/lib/platform/quoteRequestStore';
import { formatRupees } from '@/lib/platform/subscriptionPricing';
import { summarizeQuoteRequest, type QuoteRequestDetail } from '@/lib/quoteRequest';
import QuoteRequestStatusActions from '@/components/platform/QuoteRequestStatusActions';
import { PageHeader } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';

export const dynamic = 'force-dynamic';

// One quotation request from the pricing page: who asked, what they picked
// and the estimate worked out when it arrived. "Make quotation" opens the
// quotation builder filled in from it; the saved quotation is linked back.
export default async function QuoteRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const { id } = await params;
  const r = isUuid(id) ? await findQuoteRequest(id) : null;
  if (!r) notFound();
  const canEdit = platformCan(viewer, 'manageBilling');
  // Requests saved before the full breakdown was stored: work it out from
  // what was picked, at today's prices (said so on the page).
  const saved = r.summary.detail ?? null;
  const detail = saved ?? (await summarizeQuoteRequest(r.selection).catch(() => null))?.detail ?? null;
  const contact: [string, string][] = [
    ['Name', r.name],
    ['Company', r.company],
    ['Designation', r.designation],
    ['Mobile', r.mobile],
    ['Email', r.email],
    ['City', r.city],
    ['Industry', r.industry],
    ['Team size', r.team_size],
    ['Wants to see', r.interests.join(', ')],
    ['Preferred date', r.preferred_date ?? ''],
    ['Message', r.message]
  ];
  return (
    <>
      <PageHeader
        back={{ href: '/platform/plans/requests', label: 'Quotation requests' }}
        icon={Inbox}
        title={`${r.company} — ${r.summary.planName}`}
        description={`${QUOTE_REQUEST_STATUS_LABEL[r.status]} · received ${new Date(r.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}${r.handled_by ? ` · last updated by ${r.handled_by}` : ''}`}
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <QuoteRequestStatusActions id={r.id} status={r.status} canEdit={canEdit} />
            {r.quotation_id ? (
              <Link href={`/platform/plans/quotes/${r.quotation_id}`} className={styles.primary}>Open quotation {r.quotation_number ?? ''}</Link>
            ) : canEdit ? (
              <Link href={`/platform/plans/quotes?new=1&request=${r.id}`} className={styles.primary}>Make quotation</Link>
            ) : null}
          </div>
        }
      />
      <section className={styles.sectionCard} style={{ padding: 24, display: 'grid', gap: 24, gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
        <div>
          <div className={styles.section}>Contact</div>
          <Rows rows={contact} />
        </div>
        <div>
          <div className={styles.section}>Plan</div>
          {detail ? <PlanRows d={detail} /> : <Rows rows={r.summary.rows} />}
        </div>
      </section>
      {detail && <Detail d={detail} />}
      <p className={styles.hint}>
        {saved
          ? 'Prices as worked out on our server when the request arrived. Later price changes don’t alter them.'
          : detail
            ? 'This request was saved before the full breakdown was kept: the figures above are worked out from what was picked, at today’s prices.'
            : 'The plan picked is no longer offered, so only the summary saved with the request is shown.'}
        {detail?.custom ? ' The custom plan is an estimate: setup, integration and support are agreed in the quotation.' : ''}
      </p>
    </>
  );
}

function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, auto) 1fr', gap: '8px 16px', margin: '10px 0 0' }}>
      {rows
        .filter(([, v]) => v)
        .map(([k, v]) => (
          <div key={k} style={{ display: 'contents' }}>
            <dt className={styles.muted}>{k}</dt>
            <dd style={{ margin: 0, whiteSpace: 'pre-line' }}>{v}</dd>
          </div>
        ))}
    </dl>
  );
}

const n = (v: number) => v.toLocaleString('en-IN');

function PlanRows({ d }: { d: QuoteRequestDetail }) {
  return (
    <Rows
      rows={[
        ['Plan', d.custom ? `${d.planName} (custom: visitor picked every feature)` : d.planName],
        ['List price', d.planListPrice === null ? 'Custom' : `${formatRupees(d.planListPrice)} / month`],
        ['Employees', n(d.employees)],
        ['Included employees', d.includedEmployees === null ? (d.custom ? '' : 'Unlimited') : n(d.includedEmployees)],
        ['Extra employees', d.extraEmployees ? `${n(d.extraEmployees)} × ${formatRupees(d.extraEmployeePrice)}` : ''],
        ['Storage in plan', d.planStorageGb === null ? '' : `${n(d.planStorageGb)} GB`],
        ['Billing', d.cycle === 'yearly' ? 'Yearly' : 'Monthly'],
        ['Add-on multiplier', d.multiplier === null ? `Quoted (${d.tierLabel})` : `${d.multiplier}× (${d.tierLabel})`]
      ]}
    />
  );
}

function Detail({ d }: { d: QuoteRequestDetail }) {
  const per = d.cycle === 'yearly' ? 'year' : 'month';
  const totals: [string, string][] = [
    ...(d.custom ? [] : ([['Plan', formatRupees(d.planAmount)]] as [string, string][])),
    ...(d.overage ? ([[`Extra employees (${n(d.extraEmployees)})`, formatRupees(d.overage)]] as [string, string][]) : []),
    [`Features (${d.features.length})`, formatRupees(d.features.reduce((t, f) => t + f.amount, 0))],
    ...(d.storage ? ([[`File storage (${n(d.storage.gb)} GB)`, formatRupees(d.storage.amount)]] as [string, string][]) : []),
    ...(d.monthlyDiscount ? ([['Discount', `−${formatRupees(d.monthlyDiscount)}`]] as [string, string][]) : []),
    [d.custom ? 'Monthly estimate' : 'Monthly subtotal', formatRupees(d.monthly)],
    ...(d.cycle === 'yearly'
      ? ([
          ['× 12 months', formatRupees(d.annual)],
          [`Annual discount (${d.annualDiscountPct}%)`, `−${formatRupees(d.annualDiscount)}`]
        ] as [string, string][])
      : []),
    [`GST (${d.gstRate}%)`, formatRupees(d.gst)],
    [`${d.custom ? 'Estimated total' : 'Total'} per ${per}`, formatRupees(d.total)]
  ];
  return (
    <>
      <section className={styles.card}>
        <div className={styles.section} style={{ padding: '14px 16px 0' }}>Features picked ({d.features.length})</div>
        {d.features.length === 0 ? (
          <p className={styles.muted} style={{ padding: '8px 16px 16px', margin: 0 }}>No features picked.</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr><th>Feature</th><th>Department</th><th className={styles.num}>Base / month</th><th className={styles.num}>Multiplier</th><th className={styles.num}>Amount / month</th><th>Note</th></tr>
            </thead>
            <tbody>
              {d.features.map((f) => (
                <tr key={f.key}>
                  <td><strong>{f.name}</strong></td>
                  <td>{f.group || '—'}</td>
                  <td className={styles.num}>{f.base ? formatRupees(f.base) : '—'}</td>
                  <td className={styles.num}>{f.multiplier}×</td>
                  <td className={styles.num}><strong>{f.amount ? formatRupees(f.amount) : 'Free'}</strong></td>
                  <td className={styles.muted}>{f.note || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {d.storage && (
        <section className={styles.card}>
          <div className={styles.section} style={{ padding: '14px 16px 0' }}>File storage</div>
          <table className={styles.table}>
            <thead>
              <tr><th>Storage</th><th className={styles.num}>Rate / GB / month</th><th className={styles.num}>Amount / month</th></tr>
            </thead>
            <tbody>
              <tr><td><strong>{n(d.storage.gb)} GB</strong></td><td className={styles.num}>{formatRupees(d.storage.rate)}</td><td className={styles.num}><strong>{formatRupees(d.storage.amount)}</strong></td></tr>
            </tbody>
          </table>
        </section>
      )}

      {d.included.length > 0 && (
        <section className={styles.card}>
          <div className={styles.section} style={{ padding: '14px 16px 0' }}>Included in {d.planName} ({d.included.length})</div>
          <p style={{ padding: '8px 16px 16px', margin: 0 }}>{d.included.map((f) => f.name).join(', ')}</p>
        </section>
      )}

      <section className={styles.sectionCard} style={{ padding: 24 }}>
        <div className={styles.section}>Price</div>
        <dl style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '8px 24px', margin: '10px 0 0', maxWidth: 460 }}>
          {totals.map(([k, v], i) => (
            <div key={k} style={{ display: 'contents', fontWeight: i === totals.length - 1 ? 800 : undefined }}>
              <dt className={i === totals.length - 1 ? undefined : styles.muted}>{k}</dt>
              <dd style={{ margin: 0, textAlign: 'right' }}>{v}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
