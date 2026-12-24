import { redirect } from 'next/navigation';
import { TrendingUp as PageGlyph } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { loadRevenueReport } from '@/lib/platform/revenue';
import { AGING_BUCKETS, AGING_LABEL } from '@/lib/platform/revenueRules';
import { BILL_COMPONENT_LABEL, BILL_COMPONENTS } from '@/lib/platform/infraBillingRules';
import { istDate } from '@/lib/dailyReportTime';
import styles from '@/components/platform/platform.module.css';

// Revenue (docs/enterprise-saas-audit.md §16): invoiced and collected by
// month and by component (base subscription, premium modules, custom
// modules, one-time development, infrastructure, maintenance), outstanding
// payments aged by due date, and each organization's position. Billing roles
// only. Drafts and void invoices never count.

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const PERIODS = [3, 6, 12, 24] as const;

export default async function RevenuePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  if (!platformCan(viewer, 'manageBilling')) redirect('/platform');
  const raw = Number((await searchParams).months);
  const count = (PERIODS as readonly number[]).includes(raw) ? raw : 12;
  const today = istDate(new Date());
  const report = await loadRevenueReport(today.slice(0, 7), count, today);
  const shown = BILL_COMPONENTS.filter((c) => report.totals.invoiced[c] > 0 || report.totals.collected[c] > 0);
  const months = [...report.months].reverse();
  return (
    <>
      <div className={styles.pageHeadMain}>
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
        <div>
          <h1 className={styles.title}>Revenue</h1>
          <p className={styles.sub}>
            Invoiced (issued invoices, by invoice date) and collected (verified payments, by verification date), excluding GST, split by component. Outstanding is what clients still owe, including GST. Drafts and void invoices are not counted.
          </p>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {PERIODS.map((p) => (
          <Link key={p} href={`/platform/revenue?months=${p}`} className={p === count ? styles.primary : styles.secondary}>Last {p} months</Link>
        ))}
      </div>

      <div className={styles.stats}>
        <div className={styles.stat}><div className={styles.statValue}>{inr(report.totals.invoicedTotal)}</div><div className={styles.statLabel}>Invoiced, last {count} months (ex GST)</div></div>
        <div className={styles.stat}><div className={styles.statValue}>{inr(report.totals.collectedTotal)}</div><div className={styles.statLabel}>Collected, last {count} months (ex GST)</div></div>
        <div className={styles.stat}><div className={styles.statValue}>{inr(report.outstandingTotal)}</div><div className={styles.statLabel}>Outstanding now (incl. GST)</div></div>
        <div className={styles.stat}><div className={styles.statValue}>{inr(report.outstandingTotal - report.aging.current)}</div><div className={styles.statLabel}>Overdue now (incl. GST)</div></div>
      </div>

      <section className={styles.card}>
        <div style={{ padding: '14px 20px' }}><strong>By month and component</strong></div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Month</th>
                {shown.map((c) => <th key={c}>{BILL_COMPONENT_LABEL[c]}</th>)}
                <th>Invoiced</th>
                <th>Collected</th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month}>
                  <td><strong>{m.month}</strong></td>
                  {shown.map((c) => (
                    <td key={c}>
                      {m.invoiced[c] ? inr(m.invoiced[c]) : <span className={styles.muted}>—</span>}
                      {m.collected[c] > 0 && <div className={styles.muted}>{inr(m.collected[c])} in</div>}
                    </td>
                  ))}
                  <td><strong>{inr(m.invoicedTotal)}</strong></td>
                  <td>{inr(m.collectedTotal)}</td>
                </tr>
              ))}
              <tr>
                <td><strong>Total</strong></td>
                {shown.map((c) => <td key={c}><strong>{inr(report.totals.invoiced[c])}</strong><div className={styles.muted}>{inr(report.totals.collected[c])} in</div></td>)}
                <td><strong>{inr(report.totals.invoicedTotal)}</strong></td>
                <td><strong>{inr(report.totals.collectedTotal)}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className={styles.card}>
        <div style={{ padding: '14px 20px' }}><strong>Outstanding payments by age</strong></div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr>{AGING_BUCKETS.map((b) => <th key={b}>{AGING_LABEL[b]}</th>)}<th>Total</th></tr></thead>
            <tbody><tr>{AGING_BUCKETS.map((b) => <td key={b}>{inr(report.aging[b])}</td>)}<td><strong>{inr(report.outstandingTotal)}</strong></td></tr></tbody>
          </table>
        </div>
      </section>

      <section className={styles.card}>
        <div style={{ padding: '14px 20px' }}><strong>By organization</strong> <span className={styles.muted}>— invoiced and collected in the period (ex GST); outstanding now (incl. GST)</span></div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Organization</th><th>Invoiced</th><th>Collected</th><th>Outstanding</th><th>Of which overdue</th></tr></thead>
            <tbody>
              {report.byOrg.length === 0 && <tr><td colSpan={5} className={styles.muted}>No issued invoices yet.</td></tr>}
              {report.byOrg.map((o) => (
                <tr key={o.orgId}>
                  <td><Link href={`/platform/organizations/${o.orgId}`}>{o.name}</Link></td>
                  <td>{inr(o.invoiced)}</td>
                  <td>{inr(o.collected)}</td>
                  <td>{o.outstanding > 0 ? <strong>{inr(o.outstanding)}</strong> : <span className={styles.muted}>—</span>}</td>
                  <td style={o.overdue > 0 ? { color: 'var(--mx-danger)', fontWeight: 700 } : undefined}>{o.overdue > 0 ? inr(o.overdue) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
