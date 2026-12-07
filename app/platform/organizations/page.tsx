import { redirect } from 'next/navigation';
import { Building2, Plus } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { listOrganizations } from '@/lib/platform/store';
import { orgLoginUrl } from '@/lib/tenant/hostSlug';
import { PageHeader } from '@/components/platform/ui';
import OrganizationsTable from '@/components/platform/OrganizationsTable';
import styles from '@/components/platform/platform.module.css';

export default async function PlatformOrganizationsPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const orgs = await listOrganizations();
  return (
    <>
      <PageHeader
        icon={Building2}
        title="Organizations"
        description="Every customer company on MatrixIQ. Open one to manage its plan, branding, usage and cost."
        actions={platformCan(viewer, 'manageOrganizations') ? <Link href="/platform/organizations/new" className={styles.primary}><Plus size={16} /> Add organization</Link> : null}
      />
      <OrganizationsTable
        rows={orgs.map((o) => ({
          id: o.id,
          name: o.name,
          legalName: o.legal_name,
          slug: o.slug,
          status: o.status,
          plan: o.profile?.plan || '',
          users: o.user_count,
          loginUrl: orgLoginUrl(o.slug),
          createdAt: o.created_at
        }))}
      />
    </>
  );
}
