import Link from '@/components/ui/AppLink';
import { IndianRupee as PageGlyph } from 'lucide-react';
import { redirect } from 'next/navigation';
import { getPlatformViewerFromCookies } from '@/lib/platform/viewer';
import { canEditCostRates, canViewCosts, currentMonth, getCostReport, parseMonth } from '@/lib/platform/costs';
import { COST_RATE_FIELDS } from '@/lib/platform/settings';
import styles from '@/components/platform/platform.module.css';
import { subscriptionLabel } from '@/lib/platform/pricingShared';
import CostExportButton from './CostExportButton';
import CostRatesForm from './CostRatesForm';
import Input from '@/components/ui/Input';

const MB = 1024 * 1024;
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: n !== 0 && Math.abs(n) < 100 ? 2 : 0 })}`;
const mb = (bytes: number) => (bytes / MB).toLocaleString('en-IN', { maximumFractionDigits: bytes < 10 * MB ? 2 : 1 });
const negative = { color: 'var(--mx-danger)', fontWeight: 700 } as const;
/** "₹a – ₹b", or one value when both ends are the same. */
const range2 = (a: number, b: number) => (Math.round(a) === Math.round(b) ? inr(a) : `${inr(a)} – ${inr(b)}`);

/** The month to show (outside the component: it reads the clock). */
function resolveMonth(raw: string | string[] | undefined) {
  const value = typeof raw === 'string' ? raw : '';
  return parseMonth(value) ?? (parseMonth(currentMonth(new Date())) as NonNullable<ReturnType<typeof parseMonth>>);
}

export default async function PlatformCostsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  if (!canViewCosts(viewer.role)) redirect('/platform');
  const range = resolveMonth((await searchParams).month);
  let report: Awaited<ReturnType<typeof getCostReport>>;
  try {
    report = await getCostReport(range);
  } catch (error) {
    // The first calculation scans every table; on a busy database it can fail.
    console.error('[platform] cost report failed', error);
    return (
      <div className={styles.card}>
        <h1 className={styles.title}>Costs &amp; margin</h1>
        <p className={styles.sub}>Couldn’t work out the costs just now — measuring every table can take a while when the database is busy. Wait a few seconds and reload the page.</p>
        <p style={{ marginTop: 12 }}><Link href={`/platform/costs?month=${range.month}`} className={styles.primary}>Try again</Link></p>
      </div>
    );
  }
  const t = report.total;
  const tMin = report.totalMin;

  return (
    <>
      <div className={styles.pageHead}>
        <div className={styles.pageHeadMain}>
          <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
        <div>
          <h1 className={styles.title}>Costs &amp; margin</h1>
          <p className={styles.sub}>{range.label} · estimated cost to serve each organization vs. its subscription price</p>
        </div>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <form method="get" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <label htmlFor="cost-month" className={styles.muted}>Month</label>
            <Input id="cost-month" type="month" name="month" auto defaultValue={range.month} min="2020-01" />
            <button type="submit" className={styles.secondary}>Show</button>
          </form>
          <CostExportButton report={report} />
        </div>
      </div>

      <div className={styles.stats}>
        {([
          ['Total cost', range2(tMin.totalInr, t.totalInr), false],
          ['Subscription revenue', inr(t.revenueInr), false],
          // Margin is lowest at the MAX cost and highest at the MIN cost.
          ['Margin', range2(t.marginInr, tMin.marginInr), t.marginInr < 0],
          ['AI spend', range2(tMin.aiInr, t.aiInr), false],
          ['Database (all)', report.totalDbBytes === null ? '—' : `${mb(report.totalDbBytes)} MB`, false],
          ['Emails sent', t.emails.toLocaleString('en-IN'), false]
        ] as [string, string, boolean][]).map(([label, value, bad]) => (
          <div key={label} className={styles.stat}>
            <div className={styles.statValue} style={bad ? negative : undefined}>{value}</div>
            <div className={styles.statLabel}>{label}{label === 'Total cost' || label === 'Margin' || label === 'AI spend' ? ' (min – max)' : ''}</div>
          </div>
        ))}
      </div>

      <section className={styles.card}>
        <div style={{ overflowX: 'auto' }}>
          <table className={`${styles.table} ${styles.rangeTable}`}>
            <thead>
              <tr>
                <th>Organization</th><th>DB MB</th><th>Storage MB</th><th>Emails</th><th>Estimate</th><th>AI ₹</th><th>Server share ₹</th>
                <th>Total cost ₹</th><th>Subscription revenue ₹</th><th>Margin ₹</th><th></th>
              </tr>
            </thead>
            {report.rows.length === 0 && (
              <tbody><tr><td colSpan={11} className={styles.muted}>No organizations.</td></tr></tbody>
            )}
            {/* One tbody per organization: a Min row and a Max row. Usage is the
                same for both, so those cells span the two rows. */}
            {report.rows.map((r) => (
              <tbody key={r.orgId} className={styles.rangeGroup}>
                <tr>
                  <td rowSpan={2}>
                    <Link href={`/platform/organizations/${r.orgId}`}>{r.name}</Link>
                    <div className={styles.muted} style={{ textTransform: 'capitalize' }}>{subscriptionLabel(r.plan)} · {r.status === 'suspended' ? 'paused' : r.status.replace('_', ' ')}</div>
                  </td>
                  <td rowSpan={2} title={`${r.dbRows.toLocaleString('en-IN')} rows`}>{mb(r.dbBytes)}</td>
                  <td rowSpan={2} title={`${r.storageFiles.toLocaleString('en-IN')} files`}>{mb(r.storageBytes)}</td>
                  <td rowSpan={2}>{r.emails.toLocaleString('en-IN')}</td>
                  <td><span className={styles.rangeTagMin}>Min</span></td>
                  <td title={`${r.aiCalls} calls · ${r.aiTokens.toLocaleString('en-IN')} tokens · $${r.aiUsd.toFixed(2)}`}>{inr(r.min.aiInr)}</td>
                  <td title={`${r.records.toLocaleString('en-IN')} records + ${r.logins.toLocaleString('en-IN')} logins`}>{inr(r.min.serverInr)}</td>
                  <td><strong>{inr(r.min.totalInr)}</strong></td>
                  <td rowSpan={2}>{r.revenueQuoted ? <span className={styles.muted}>Quoted</span> : inr(r.revenueInr)}</td>
                  <td style={r.min.marginInr < 0 ? negative : undefined}>{inr(r.min.marginInr)}</td>
                  <td rowSpan={2}>
                    <Link href={`/platform/costs/${r.orgId}?month=${range.month}`} className={styles.smallBtn}>View</Link>
                  </td>
                </tr>
                <tr>
                  <td><span className={styles.rangeTagMax}>Max</span></td>
                  <td>{inr(r.aiInr)}</td>
                  <td>{inr(r.serverInr)}</td>
                  <td><strong>{inr(r.totalInr)}</strong></td>
                  <td style={r.marginInr < 0 ? negative : undefined}>{inr(r.marginInr)}</td>
                </tr>
              </tbody>
            ))}
            {report.rows.length > 0 && (
              <tbody className={`${styles.rangeGroup} ${styles.rangeTotal}`}>
                <tr>
                  <td rowSpan={2}><strong>Total</strong></td>
                  <td rowSpan={2}><strong>{mb(t.dbBytes)}</strong></td>
                  <td rowSpan={2}><strong>{mb(t.storageBytes)}</strong></td>
                  <td rowSpan={2}><strong>{t.emails.toLocaleString('en-IN')}</strong></td>
                  <td><span className={styles.rangeTagMin}>Min</span></td>
                  <td><strong>{inr(tMin.aiInr)}</strong></td>
                  <td><strong>{inr(tMin.serverInr)}</strong></td>
                  <td><strong>{inr(tMin.totalInr)}</strong></td>
                  <td rowSpan={2}><strong>{inr(t.revenueInr)}</strong></td>
                  <td style={tMin.marginInr < 0 ? negative : undefined}><strong>{inr(tMin.marginInr)}</strong></td>
                  <td rowSpan={2} />
                </tr>
                <tr>
                  <td><span className={styles.rangeTagMax}>Max</span></td>
                  <td><strong>{inr(t.aiInr)}</strong></td>
                  <td><strong>{inr(t.serverInr)}</strong></td>
                  <td><strong>{inr(t.totalInr)}</strong></td>
                  <td style={t.marginInr < 0 ? negative : undefined}><strong>{inr(t.marginInr)}</strong></td>
                </tr>
              </tbody>
            )}
          </table>
        </div>
      </section>

      <section className={styles.card}>
        <h2 className={styles.section}>How this is estimated</h2>
        <ul className={styles.muted} style={{ lineHeight: 1.6 }}>
          <li>Database: the space each organization’s data takes on our server, priced at the database ₹ per GB rate (row bytes across every tenant table; indexes and overhead not attributed), a snapshot from {new Date(report.dbGeneratedAt).toLocaleString('en-IN')}, used for any month. A fixed database bill is split by share of bytes.</li>
          <li>File storage ({report.storage.backend === 's3' ? 'S3' : 'database'}): {report.storage.status === 'ok' ? 'measured' : report.storage.status === 'partial' ? 'partly measured' : 'unavailable'}{report.storage.message ? ` — ${report.storage.message}` : ''}. Snapshot, refreshed hourly.</li>
          <li>Email: recipients counted per send{report.emailCounterAvailable ? '' : ' — the counter table is not migrated yet, so 0'}; sends before the counter existed are not known.</li>
          <li>AI: cost recorded per call in ai_runs{report.aiAvailable ? '' : ' (unavailable)'}, converted at the USD → INR rate.</li>
          <li>Server share: the monthly server bill (app + database on our own server) split by activity (records created + logins in the month).</li>
          <li>Min and Max: every cost is worked out twice — with the min rates and with the max rates under Cost rates — so each organization shows its lowest and highest likely cost. Usage is the same for both.</li>
          <li>Revenue: what the organization is billed per month — its agreed subscription price, users above the agreed number, and modules added later — for active / past-due organizations; trials and paused organizations pay 0; prices not agreed yet are not counted.</li>
        </ul>
        {report.warnings.length > 0 && <ul className={styles.muted}>{report.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      </section>

      <section className={styles.card}>
        <CostRatesForm
          initial={report.rates}
          initialMin={report.minRates}
          fields={COST_RATE_FIELDS}
          canEdit={canEditCostRates(viewer.role)}
          updatedAt={report.ratesUpdatedAt}
          updatedBy={report.ratesUpdatedBy}
        />
      </section>
    </>
  );
}
