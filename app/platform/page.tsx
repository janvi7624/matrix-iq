import { redirect } from 'next/navigation';
import { AlertTriangle, BarChart3, Building2, CheckCircle2, Clock, CreditCard, HeartPulse, IndianRupee, PauseCircle, Plus, Tags, Users } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies } from '@/lib/platform/viewer';
import { serviceLabel, serviceState } from '@/lib/platform/serviceLifecycle';
import { listOrganizations, listPlatformAudit, type OrganizationRow } from '@/lib/platform/store';
import { Avatar, EmptyState, Section, StatCard, StatGrid, StatusBadge } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';

/** Organizations that want a look: trial or subscription ending within 7 days or ended, suspended, past due, or nobody active. Reads the clock, so it lives outside the component. */
function needingAttention(orgs: OrganizationRow[]): { org: OrganizationRow; reason: string }[] {
  const now = new Date();
  const out: { org: OrganizationRow; reason: string }[] = [];
  for (const o of orgs) {
    const state = serviceState(o, now);
    if (state.phase === 'grace' || state.phase === 'stopped' || (state.phase === 'current' && (state.daysLeft ?? 0) <= 7)) {
      out.push({ org: o, reason: serviceLabel(state) ?? '' });
      continue;
    }
    if (o.status === 'suspended') out.push({ org: o, reason: 'Suspended' });
    else if (o.status === 'past_due') out.push({ org: o, reason: 'Payment overdue' });
    else if (o.user_count === 0) out.push({ org: o, reason: 'No active employees yet' });
  }
  return out;
}

function greeting(): string {
  const hour = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()));
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

const QUICK = [
  { href: '/platform/organizations/new', icon: Plus, title: 'Add organization', text: 'Set up a new customer' },
  { href: '/platform/analytics', icon: BarChart3, title: 'Usage & analytics', text: 'Who uses what' },
  { href: '/platform/costs', icon: IndianRupee, title: 'Costs & margin', text: 'What each customer costs' },
  { href: '/platform/plans', icon: Tags, title: 'Pricing', text: 'Modules, users, storage, GST' },
  { href: '/platform/billing', icon: CreditCard, title: 'Billing', text: 'Invoices and payments' },
  { href: '/platform/health', icon: HeartPulse, title: 'System health', text: 'Jobs, email, database' }
];

export default async function PlatformDashboardPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const [orgs, audit] = await Promise.all([listOrganizations(), listPlatformAudit(undefined, 8)]);
  const count = (status: string) => orgs.filter((o) => o.status === status).length;
  const employees = orgs.reduce((n, o) => n + (o.user_count || 0), 0);
  const attention = needingAttention(orgs);
  const firstName = (viewer.name || viewer.email).split(/[\s@]/)[0];

  return (
    <>
      <div className={styles.welcome}>
        <div>
          <h1>{greeting()}, {firstName}</h1>
          <p>
            {orgs.length} organization{orgs.length === 1 ? '' : 's'} on MatrixIQ · {employees} active employee{employees === 1 ? '' : 's'}
            {attention.length ? ` · ${attention.length} need${attention.length === 1 ? 's' : ''} attention` : ' · everything looks fine'}
          </p>
        </div>
        <div className={styles.pageActions}>
          <Link href="/platform/organizations" className={styles.secondary}>View organizations</Link>
          <Link href="/platform/organizations/new" className={styles.primary}><Plus size={16} /> Add organization</Link>
        </div>
      </div>

      <StatGrid>
        <StatCard icon={Building2} tone="brand" label="Organizations" value={orgs.length} hint="All customers on the platform" />
        <StatCard icon={CheckCircle2} tone="green" label="Active" value={count('active')} hint="Paying / on contract" />
        <StatCard icon={Clock} tone="blue" label="On trial" value={count('trial')} hint={`${attention.filter((a) => a.reason.startsWith('Trial')).length} ending or ended`} />
        <StatCard icon={PauseCircle} tone="amber" label="Suspended" value={count('suspended')} />
        <StatCard icon={Users} tone="violet" label="Active employees" value={employees} hint="Across every organization" />
      </StatGrid>

      <div className={styles.quickGrid}>
        {QUICK.map(({ href, icon: Icon, title, text }) => (
          <Link key={href} href={href} className={styles.quickCard}>
            <span className={styles.statIcon} style={{ background: 'var(--mx-brand-subtle)', color: 'var(--mx-brand)' }}><Icon size={18} /></span>
            <span>
              <strong>{title}</strong>
              <span>{text}</span>
            </span>
          </Link>
        ))}
      </div>

      <div className={styles.twoCol}>
        <Section title="Needs attention" icon={AlertTriangle} description="Trials and subscriptions ending or ended, suspended or overdue customers, and organizations nobody uses yet." flush>
          {attention.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="All good" text="No organization needs a look right now." />
          ) : (
            <div className={styles.list}>
              {attention.map(({ org, reason }) => (
                <Link key={org.id} href={`/platform/organizations/${org.id}`} className={styles.listRow}>
                  <Avatar name={org.name} large />
                  <span className={styles.listMain}>
                    <strong>{org.name}</strong>
                    <span className={styles.muted}>{reason}</span>
                  </span>
                  <StatusBadge status={org.status} />
                </Link>
              ))}
            </div>
          )}
        </Section>

        <Section title="Recent activity" description="The latest platform actions." actions={<Link href="/platform/audit" className={styles.smallBtn}>View all</Link>} flush>
          {audit.length === 0 ? (
            <EmptyState title="Nothing yet" text="Platform actions — logins, organizations created, subscription changes — appear here." />
          ) : (
            <div className={styles.list}>
              {audit.map((a) => (
                <div key={a.id} className={styles.listRow}>
                  <Avatar name={a.actor_email} />
                  <span className={styles.listMain}>
                    <strong>{a.action}</strong>
                    <span className={styles.muted}>{a.actor_email} · {new Date(a.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>
    </>
  );
}
