import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import { findUserById } from '@/lib/userStore';
import AppShell from '@/components/AppShell';
import AccessDenied from '@/components/AccessDenied';
import OrgInfrastructureSettings from '@/components/OrgInfrastructureSettings';

// Administration › Infrastructure (docs/enterprise-saas-audit.md §15): the
// organization's own infrastructure, masked, and requests to NANTA TECH.
// proxy.ts lets only privileged accounts into /settings; this page and
// /api/settings/infrastructure narrow that to Super Admin.
export default async function InfrastructureSettingsPage() {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');
  const user = await findUserById(session.sub);
  if (!user) redirect('/login');
  if (user.role !== 'superadmin') {
    return <AccessDenied title="Infrastructure is restricted" message="Only a Super Admin can view and change where this organization's data is kept." />;
  }
  return (
    <AppShell title="Infrastructure" subtitle="Administration › where your data is kept, its health and usage, and requests to NANTA TECH.">
      <OrgInfrastructureSettings />
    </AppShell>
  );
}
