import Link from '@/components/ui/AppLink';
import { BarChart3 as PageGlyph } from 'lucide-react';
import { redirect } from 'next/navigation';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { getPlatformUsage, type PlatformModuleUsage } from '@/lib/platform/usage';
import styles from '@/components/platform/platform.module.css';
import { subscriptionLabel } from '@/lib/platform/pricingShared';
import DailyBarChart from './DailyBarChart';

const fmt = (n: number) => n.toLocaleString('en-IN');

function FeatureTable({ modules, orgCount }: { modules: PlatformModuleUsage[]; orgCount: number }) {
  return (
    <table className={styles.table}>
      <thead><tr><th>Module</th><th>Records (30d)</th><th>Orgs using</th><th>All time</th></tr></thead>
      <tbody>
        {modules.length === 0 && <tr><td colSpan={4} className={styles.muted}>No data.</td></tr>}
        {modules.map((m) => (
          <tr key={m.key}>
            <td>{m.name}</td>
            <td>{fmt(m.last30)}</td>
            <td>{m.orgsUsing} / {orgCount}</td>
            <td className={styles.muted}>{fmt(m.total)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function PlatformAnalyticsPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  if (!platformCan(viewer, 'viewOrganizations')) redirect('/platform');
  const usage = await getPlatformUsage();
  const t = usage.totals;
  const mostUsed = usage.modules.slice(0, 8);
  const leastUsed = [...usage.modules].reverse().slice(0, 8);

  return (
    <>
      <div className={styles.pageHead}>
        <div className={styles.pageHeadMain}>
          <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
        <div>
          <h1 className={styles.title}>Usage &amp; analytics</h1>
          <p className={styles.sub}>
            Last 30 days, India time · refreshed every 5 minutes (as of {new Date(usage.generatedAt).toLocaleTimeString('en-IN')})
          </p>
        </div>
        </div>
      </div>

      <div className={styles.stats}>
        {([
          ['Organizations', t.organizations],
          ['Employees', t.employees],
          ['Active today', t.active1d],
          ['Active 7 days', t.active7d],
          ['Active 30 days', t.active30d],
          ['Records created (30d)', t.recordsLast30],
          ['Logins (30d)', t.loginsLast30]
        ] as [string, number][]).map(([label, value]) => (
          <div key={label} className={styles.stat}>
            <div className={styles.statValue}>{fmt(value)}</div>
            <div className={styles.statLabel}>{label}</div>
          </div>
        ))}
      </div>

      <section className={styles.card} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 24 }}>
        <DailyBarChart title="Records created per day — all organizations" unit="records" points={usage.daily.map((d) => ({ day: d.day, value: d.records }))} />
        <DailyBarChart title="Successful logins per day — all organizations" unit="logins" points={usage.daily.map((d) => ({ day: d.day, value: d.logins }))} />
      </section>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 20 }}>
        <section className={styles.card}>
          <h2 className={styles.section}>Most used features</h2>
          <FeatureTable modules={mostUsed} orgCount={t.organizations} />
        </section>
        <section className={styles.card}>
          <h2 className={styles.section}>Least used features</h2>
          <FeatureTable modules={leastUsed} orgCount={t.organizations} />
        </section>
      </div>

      <section className={styles.card}>
        <h2 className={styles.section}>By organization</h2>
        <div style={{ overflowX: 'auto' }}>
          <table className={styles.table}>
            <thead>
              <tr><th>Organization</th><th>Employees</th><th>Active 7d</th><th>Active 30d</th><th>Records 30d</th><th>Logins 30d</th><th>Top modules</th><th>Unused modules (30d)</th></tr>
            </thead>
            <tbody>
              {usage.orgs.length === 0 && <tr><td colSpan={8} className={styles.muted}>No organizations.</td></tr>}
              {usage.orgs.map((o) => (
                <tr key={o.orgId}>
                  <td>
                    <Link href={`/platform/organizations/${o.orgId}`}>{o.name}</Link>
                    <div className={styles.muted} style={{ textTransform: 'capitalize' }}>{subscriptionLabel(o.plan)} · {o.status.replace('_', ' ')}</div>
                  </td>
                  <td>{fmt(o.employees.total)}</td>
                  <td>{fmt(o.employees.active7d)}</td>
                  <td>{fmt(o.employees.active30d)}</td>
                  <td>{fmt(o.recordsLast30)}</td>
                  <td>{fmt(o.loginsLast30)}</td>
                  <td>{o.topModules.join(', ') || <span className={styles.muted}>—</span>}</td>
                  <td className={styles.muted} title={o.unusedModules.join(', ')}>
                    {o.unusedModules.length === 0 ? 'None' : `${o.unusedModules.length}: ${o.unusedModules.slice(0, 4).join(', ')}${o.unusedModules.length > 4 ? '…' : ''}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className={styles.muted}>
        Active = a successful sign-in in the window (staying signed in does not count). Records = rows created in the main module tables
        (leads, quotations, projects, demos, visits, reports, tasks, expenses, tickets, AI calls …); deleted rows are excluded from totals.
      </p>
      {usage.warnings.length > 0 && (
        <section className={styles.card}>
          <h2 className={styles.section}>Not measured on this database</h2>
          <ul className={styles.muted}>{usage.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </section>
      )}
    </>
  );
}
