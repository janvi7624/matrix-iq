import { redirect } from 'next/navigation';
import { Building2, CheckCircle2, Clock, Plus, Users } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { listOrganizations, originalSlug, type OrganizationRow } from '@/lib/platform/store';
import { serviceLabel, serviceState } from '@/lib/platform/serviceLifecycle';
import { platformOrgLogoUrl } from '@/lib/platform/orgLogo';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';
import { orgLoginUrl } from '@/lib/tenant/hostSlug';
import { PageHeader, StatCard, StatGrid } from '@/components/platform/ui';
import OrganizationsTable from '@/components/platform/OrganizationsTable';
import styles from '@/components/platform/platform.module.css';
import { subscriptionLabel } from '@/lib/platform/pricingShared';

/** Reads the clock, so outside the component. */
const serviceSummary = (org: OrganizationRow) => serviceLabel(serviceState(org, new Date()));

export default async function PlatformOrganizationsPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const all = await listOrganizations({ includeDeleted: true });
  const orgs = all.filter((o) => o.status !== 'deleted');
  const count = (status: string) => all.filter((o) => o.status === status).length;
  const employees = orgs.reduce((sum, o) => sum + o.user_count, 0);

  return (
    <>
      <PageHeader
        icon={Building2}
        title="Organizations"
        description="Every customer company on MatrixIQ. Click an organization to manage its details, sign-in, subscription, branding, usage and cost."
        actions={platformCan(viewer, 'manageOrganizations') ? <Link href="/platform/organizations/new" className={styles.primary}><Plus size={16} /> Add organization</Link> : null}
      />
      <StatGrid>
        <StatCard icon={Building2} tone="brand" label="Organizations" value={orgs.length} hint={count('deleted') ? `${count('deleted')} deleted` : undefined} />
        <StatCard icon={CheckCircle2} tone="green" label="Active" value={count('active')} />
        <StatCard icon={Clock} tone="blue" label="On trial" value={count('trial')} hint={count('suspended') ? `${count('suspended')} paused` : undefined} />
        <StatCard icon={Users} tone="violet" label="Employees" value={employees} hint="Across all organizations" />
      </StatGrid>
      <OrganizationsTable
        rows={all.map((o) => ({
          id: o.id,
          name: o.name,
          legalName: o.legal_name,
          slug: originalSlug(o),
          status: o.status,
          subscription: o.profile?.plan ? subscriptionLabel(o.profile.plan) : '',
          users: o.user_count,
          loginUrl: orgLoginUrl(o.slug),
          createdAt: o.created_at,
          service: serviceSummary(o),
          logoUrl: platformOrgLogoUrl(o),
          isHome: o.id === NANTA_ORG_ID,
          deletedAt: o.status === 'deleted' ? o.profile?.deleted?.at ?? null : null,
          deletedBy: o.status === 'deleted' ? o.profile?.deleted?.by ?? null : null
        }))}
        canManage={platformCan(viewer, 'manageOrganizations')}
      />
    </>
  );
}
