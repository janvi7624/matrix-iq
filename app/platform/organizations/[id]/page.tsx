import Link from '@/components/ui/AppLink';
import { notFound, redirect } from 'next/navigation';
import { isUuid } from '@/lib/db';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { findOrganization, listPlatformAudit } from '@/lib/platform/store';
import { orgLoginUrl } from '@/lib/tenant/hostSlug';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';
import OrgStatusActions from '@/components/platform/OrgStatusActions';
import BrandingEditor from '@/components/platform/BrandingEditor';
import OrgUsagePanel from '@/components/platform/OrgUsagePanel';
import OrgCostPanel from '@/components/platform/OrgCostPanel';
import OrgPlanControl from '@/components/platform/OrgPlanControl';
import { listPlatformPlans } from '@/lib/platform/planStore';
import { Avatar, PageHeader, Section, StatCard, StatGrid, StatusBadge } from '@/components/platform/ui';
import { Building2, CalendarDays, Clock, Tags, Users } from 'lucide-react';
import styles from '@/components/platform/platform.module.css';

/** Days until the trial ends (negative once it has), or null when not on a trial. Reads the clock, so outside the component. */
function trialDaysLeft(trialEndsAt: string | null): number | null {
  if (!trialEndsAt) return null;
  return Math.ceil((new Date(trialEndsAt).getTime() - Date.now()) / 86_400_000);
}

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'branding', label: 'Branding' },
  { key: 'usage', label: 'Usage' },
  { key: 'cost', label: 'Cost & margin' },
  { key: 'activity', label: 'Activity' }
] as const;
type TabKey = (typeof TABS)[number]['key'];

export default async function OrganizationDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const org = await findOrganization(id);
  if (!org) notFound();
  const rawTab = (await searchParams).tab;
  const tab: TabKey = (TABS.map((t) => t.key) as string[]).includes(String(rawTab)) ? (rawTab as TabKey) : 'overview';
  const p = org.profile || {};
  const canManage = platformCan(viewer, 'manageOrganizations');

  const plans = canManage ? (await listPlatformPlans()).filter((x) => x.is_active || x.id === p.plan).map((x) => ({ id: x.id, name: x.name })) : [];
  const trialDays = trialDaysLeft(org.trial_ends_at);

  return (
    <>
      <PageHeader
        back={{ href: '/platform/organizations', label: 'Organizations' }}
        title={
          <span className={styles.cellMain}>
            <Avatar name={org.name} large />
            <span>{org.name}</span>
          </span>
        }
        description={
          <span className={styles.inlineRow}>
            <StatusBadge status={org.status} />
            {p.plan && <span className={styles.chip}>{p.plan} plan</span>}
            <span className={styles.code}>{orgLoginUrl(org.slug).replace(/^https?:\/\//, '')}</span>
          </span>
        }
        actions={<OrgStatusActions id={org.id} status={org.status} canManage={canManage} isHome={org.id === NANTA_ORG_ID} />}
      />

      <nav className={styles.tabs}>
        {TABS.map((t) => (
          <Link key={t.key} href={`/platform/organizations/${org.id}?tab=${t.key}`} className={`${styles.tab} ${tab === t.key ? styles.tabActive : ''}`}>
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === 'overview' && (
        <>
          <StatGrid>
            <StatCard icon={Users} tone="violet" label="Active employees" value={org.user_count} />
            <StatCard icon={Tags} tone="brand" label="Plan" value={<span style={{ textTransform: 'capitalize' }}>{p.plan || '—'}</span>} />
            <StatCard
              icon={Clock}
              tone={trialDays !== null && trialDays <= 7 ? 'amber' : 'blue'}
              label="Trial"
              value={trialDays === null ? '—' : trialDays < 0 ? 'Ended' : `${trialDays} day${trialDays === 1 ? '' : 's'} left`}
              hint={org.trial_ends_at ? `Ends ${new Date(org.trial_ends_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}` : 'Not on a trial'}
            />
            <StatCard icon={CalendarDays} tone="slate" label="Customer since" value={new Date(org.created_at).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })} />
          </StatGrid>

          <div className={styles.twoCol}>
            <Section title="Company details" icon={Building2}>
              <dl className={styles.dl}>
                <dt>Legal name</dt><dd>{org.legal_name || '—'}</dd>
                <dt>Short name</dt><dd>{org.slug}</dd>
                <dt>Sign-in address</dt><dd><span className={styles.code}>{orgLoginUrl(org.slug)}</span></dd>
                <dt>GSTIN</dt><dd>{p.gstin || '—'}</dd>
                <dt>Address</dt><dd>{p.address || '—'}</dd>
                <dt>Contact</dt><dd>{[p.contactName, p.contactEmail, p.contactPhone].filter(Boolean).join(' · ') || '—'}</dd>
              </dl>
            </Section>
            <Section title="Plan" icon={Tags} description="Move this organization to another plan, or start / extend a trial.">
              {canManage ? <OrgPlanControl orgId={org.id} current={p.plan || ''} plans={plans} /> : <p className={styles.muted}>Only platform owners and admins can change plans.</p>}
            </Section>
          </div>
        </>
      )}

      {tab === 'branding' && <BrandingEditor orgId={org.id} canEdit={canManage} />}
      {tab === 'usage' && <OrgUsagePanel orgId={org.id} />}
      {tab === 'cost' && <OrgCostPanel orgId={org.id} />}

      {tab === 'activity' && (
        <section className={styles.card}>
          <table className={styles.table}>
            <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
            <tbody>
              {(await listPlatformAudit(id)).map((a) => (
                <tr key={a.id}><td className={styles.muted}>{new Date(a.at).toLocaleString('en-IN')}</td><td>{a.actor_email}</td><td>{a.action}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
