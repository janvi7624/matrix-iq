import { notFound, redirect } from 'next/navigation';
import { Building2, Database, HardDrive, IndianRupee, Mail, Sparkles, Server, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { isUuid } from '@/lib/db';
import { getPlatformViewerFromCookies } from '@/lib/platform/viewer';
import { canViewCosts, currentMonth, getOrgCostReport, parseMonth } from '@/lib/platform/costs';
import { summarizeCost, type CostSummaryLine } from '@/lib/platform/costSummary';
import { OrgLogo, EmptyState, PageHeader, Section, StatCard, StatGrid, StatusBadge } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';
import { subscriptionLabel } from '@/lib/platform/pricingShared';
import Input from '@/components/ui/Input';
import { findOrganization } from '@/lib/platform/store';
import { platformOrgLogoUrl } from '@/lib/platform/orgLogo';

// Costs & margin → View: everything one organization cost us in a month, each
// part explained (what was measured × which rate), then revenue and margin,
// its biggest tables and a 6-month history.

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: n !== 0 && Math.abs(n) < 100 ? 2 : 0 })}`;
/** "₹a – ₹b", or one value when both ends are the same. */
const range2 = (a: number, b: number) => (Math.round(a) === Math.round(b) ? inr(a) : `${inr(a)} – ${inr(b)}`);
const mb = (bytes: number) => (bytes / 1024 / 1024).toLocaleString('en-IN', { maximumFractionDigits: 2 });

const LINE_ICON: Record<CostSummaryLine['key'], typeof Database> = {
  database: Database,
  databasePlan: Database,
  storage: HardDrive,
  email: Mail,
  ai: Sparkles,
  server: Server
};
const LINE_COLOR: Record<CostSummaryLine['key'], string> = {
  database: '#2563eb',
  databasePlan: '#60a5fa',
  storage: '#7c3aed',
  email: '#0891b2',
  ai: '#db2777',
  server: '#ea580c'
};

/** The month to show (outside the component: it reads the clock). */
function resolveMonth(raw: string | string[] | undefined) {
  return parseMonth(typeof raw === 'string' ? raw : '') ?? (parseMonth(currentMonth(new Date())) as NonNullable<ReturnType<typeof parseMonth>>);
}

export default async function OrgCostSummaryPage({
  params,
  searchParams
}: {
  params: Promise<{ orgId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  if (!canViewCosts(viewer.role)) redirect('/platform');
  const { orgId } = await params;
  if (!isUuid(orgId)) notFound();
  const range = resolveMonth((await searchParams).month);
  // The first calculation scans every table and can be slow on a busy
  // database; show a friendly "try again" instead of an error page.
  // Its uploaded logo for the header.
  const org = await findOrganization(orgId).catch(() => null);
  let report: Awaited<ReturnType<typeof getOrgCostReport>>;
  try {
    report = await getOrgCostReport(orgId, range);
  } catch (error) {
    console.error('[platform] cost summary failed', error);
    return (
      <>
        <PageHeader back={{ href: `/platform/costs?month=${range.month}`, label: 'Costs & margin' }} title="Cost summary" />
        <div className={styles.card}>
          <EmptyState
            icon={Wallet}
            title="Couldn’t work out the costs just now"
            text="Measuring every table can take a while when the database is busy. Wait a few seconds and try again."
            action={<Link href={`/platform/costs/${orgId}?month=${range.month}`} className={styles.primary}>Try again</Link>}
          />
        </div>
      </>
    );
  }
  if (!report) notFound();
  const r = report.row;
  // Max = the row's own figures at the max rates; min = the same usage at the min rates.
  const summary = summarizeCost(r, report.rates);
  const summaryMin = summarizeCost({ ...r, ...r.min }, report.minRates);
  const minLine = (key: CostSummaryLine['key']) => summaryMin.lines.find((l) => l.key === key);
  const loss = summary.marginInr < 0;

  return (
    <>
      <PageHeader
        back={{ href: `/platform/costs?month=${range.month}`, label: 'Costs & margin' }}
        title={
          <span className={styles.cellMain}>
            <OrgLogo name={r.name} logoUrl={org ? platformOrgLogoUrl(org) : null} size={48} />
            <span>{r.name} — cost summary</span>
          </span>
        }
        description={
          <span className={styles.inlineRow}>
            <StatusBadge status={r.status} />
            {r.plan && <span className={styles.chip}>{subscriptionLabel(r.plan)}</span>}
            <span>{range.label}</span>
          </span>
        }
        actions={
          <>
            <form method="get" className={styles.inlineRow}>
              <Input type="month" name="month" auto defaultValue={range.month} min="2020-01" aria-label="Month" />
              <button type="submit" className={styles.secondary}>Show</button>
            </form>
            <Link href={`/platform/organizations/${orgId}`} className={styles.secondary}><Building2 size={16} /> Organization</Link>
          </>
        }
      />

      <div className={loss ? styles.error : styles.notice} style={{ gridColumn: 'auto' }}>
        {loss ? <TrendingDown size={18} /> : <TrendingUp size={18} />}
        <span>
          In {range.label}, {r.name} cost us between <strong>{inr(summaryMin.totalInr)}</strong> and <strong>{inr(summary.totalInr)}</strong>
          {summary.revenueQuoted ? ' (its price is not agreed yet, so revenue isn’t priced here)' : <> against <strong>{inr(summary.revenueInr)}</strong> subscription revenue</>}
          {!summary.revenueQuoted && (
            <> — a margin of <strong>{inr(summary.marginInr)}</strong> to <strong>{inr(summaryMin.marginInr)}</strong>{summary.marginPct !== null ? ` (${summary.marginPct.toFixed(0)}%${summaryMin.marginPct !== null && Math.round(summaryMin.marginPct) !== Math.round(summary.marginPct) ? ` to ${summaryMin.marginPct.toFixed(0)}%` : ''})` : ''}</>
          )}
          .{summary.biggest && summary.totalInr > 0 ? ` The biggest part is ${summary.biggest.label.toLowerCase()} at ${summary.biggest.sharePct.toFixed(0)}%.` : ''}
        </span>
      </div>

      <StatGrid>
        <StatCard icon={Wallet} tone="red" label="Total cost (min – max)" value={range2(summaryMin.totalInr, summary.totalInr)} hint="Database + storage + email + AI + server" />
        <StatCard icon={IndianRupee} tone="green" label="Subscription revenue" value={summary.revenueQuoted ? 'Quoted' : inr(summary.revenueInr)} hint={r.status === 'trial' ? 'On trial — not billed yet' : 'Monthly subscription price'} />
        <StatCard icon={loss ? TrendingDown : TrendingUp} tone={loss ? 'red' : 'blue'} label="Margin (at max – min cost)" value={summary.revenueQuoted ? '—' : range2(summary.marginInr, summaryMin.marginInr)} hint={summary.marginPct !== null ? `${summary.marginPct.toFixed(0)}% of revenue` : 'No revenue this month'} />
        <StatCard icon={Database} tone="violet" label="Records & data" value={r.dbRows.toLocaleString('en-IN')} hint={`${mb(r.dbBytes)} MB in the database`} />
      </StatGrid>

      <Section title="Cost breakdown" icon={Wallet} description="Each part of the cost: what was measured, the rate (min – max), and the amount at the min and the max rates." flush>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr><th>Part</th><th>What was measured</th><th>Rate (min – max)</th><th>Calculation (at max)</th><th className={styles.num}><span className={styles.rangeTagMin}>Min</span> ₹</th><th className={styles.num}><span className={styles.rangeTagMax}>Max</span> ₹</th><th style={{ width: 150 }}>Share of cost</th></tr>
            </thead>
            <tbody>
              {summary.lines.map((line) => {
                const Icon = LINE_ICON[line.key];
                return (
                  <tr key={line.key}>
                    <td>
                      <span className={styles.cellMain}>
                        <span className={styles.statIcon} style={{ background: `${LINE_COLOR[line.key]}1a`, color: LINE_COLOR[line.key] }}><Icon size={17} /></span>
                        <strong>{line.label}</strong>
                      </span>
                    </td>
                    <td>{line.measured}</td>
                    <td className={styles.muted}>{minLine(line.key) && minLine(line.key)!.rate !== line.rate ? `${minLine(line.key)!.rate} – ${line.rate}` : line.rate}</td>
                    <td className={styles.muted}>{line.formula}</td>
                    <td className={styles.num}>{inr(minLine(line.key)?.amountInr ?? line.amountInr)}</td>
                    <td className={styles.num}><strong>{inr(line.amountInr)}</strong></td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{ flex: 1, height: 8, borderRadius: 999, background: '#eef2f7', overflow: 'hidden' }}>
                          <div style={{ width: `${Math.min(100, line.sharePct)}%`, height: '100%', background: LINE_COLOR[line.key] }} />
                        </div>
                        <span className={styles.muted} style={{ width: 36, textAlign: 'right' }}>{line.sharePct.toFixed(0)}%</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
              <tr>
                <td colSpan={4}><strong>Total cost</strong></td>
                <td className={styles.num}><strong>{inr(summaryMin.totalInr)}</strong></td>
                <td className={styles.num}><strong>{inr(summary.totalInr)}</strong></td>
                <td />
              </tr>
              <tr>
                <td colSpan={4}>Subscription revenue</td>
                <td className={styles.num}>{summary.revenueQuoted ? 'Quoted' : inr(summary.revenueInr)}</td>
                <td className={styles.num}>{summary.revenueQuoted ? 'Quoted' : inr(summary.revenueInr)}</td>
                <td />
              </tr>
              <tr>
                <td colSpan={4}><strong>Margin</strong></td>
                <td className={styles.num} style={summaryMin.marginInr < 0 ? { color: 'var(--mx-danger)' } : { color: 'var(--mx-success)' }}><strong>{summary.revenueQuoted ? '—' : inr(summaryMin.marginInr)}</strong></td>
                <td className={styles.num} style={loss ? { color: 'var(--mx-danger)' } : { color: 'var(--mx-success)' }}><strong>{summary.revenueQuoted ? '—' : inr(summary.marginInr)}</strong></td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      </Section>

      <div className={styles.twoCol}>
        <Section title="Where its data is" icon={Database} description="Its biggest database tables (records and size)." flush>
          <div className={styles.tableWrap}>
            <table className={styles.table} style={{ minWidth: 0 }}>
              <thead><tr><th>Table</th><th className={styles.num}>Records</th><th className={styles.num}>Size</th></tr></thead>
              <tbody>
                {report.dbTables.length === 0 && <tr><td colSpan={3} className={styles.muted}>No data yet.</td></tr>}
                {report.dbTables.map((t) => (
                  <tr key={t.table}>
                    <td>{t.table.replace(/_/g, ' ')}</td>
                    <td className={styles.num}>{t.rows.toLocaleString('en-IN')}</td>
                    <td className={styles.num}>{mb(t.bytes)} MB</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="Last 6 months" icon={Mail} description="Emails sent and AI spend month by month." flush>
          <div className={styles.tableWrap}>
            <table className={styles.table} style={{ minWidth: 0 }}>
              <thead><tr><th>Month</th><th className={styles.num}>Emails</th><th className={styles.num}>AI calls</th><th className={styles.num}>AI ₹</th></tr></thead>
              <tbody>
                {report.history.map((h) => (
                  <tr key={h.month}>
                    <td>{h.month}</td>
                    <td className={styles.num}>{h.emails.toLocaleString('en-IN')}</td>
                    <td className={styles.num}>{h.aiCalls.toLocaleString('en-IN')}</td>
                    <td className={styles.num}>{inr(h.aiUsd * report.rates.usdToInr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      </div>

      <p className={styles.muted}>
        Rates are set under Costs &amp; margin → Cost rates. Database and file storage are a current snapshot (refreshed hourly); email counting started when usage tracking was switched on
        {report.emailCounterAvailable ? '' : ' — not yet, so emails show 0'}.
      </p>
    </>
  );
}
