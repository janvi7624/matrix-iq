import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import { findUserById } from '@/lib/userStore';
import { resolveIsPrivileged } from '@/lib/permissions';
import { isModuleAccessAllowed } from '@/lib/moduleConfigStore';
import { ASSET_MODULE_KEY, resolveAssetAccess } from '@/lib/assetAccess';
import HrAssetsView from '@/components/HrAssetsView';

// Not requireHrPage: access here is per person — admins, the HR Manager and
// the asset handlers an admin names, each for some asset departments such as
// IT (lib/assetAccess.ts) — the same rule the menu and every /api/hr/assets
// route apply.
export default async function HrAssetsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');
  const user = await findUserById(session.sub);
  if (!user) redirect('/login');

  const viewer = { role: user.role, username: user.username, isPrivileged: await resolveIsPrivileged(user.role) };
  if (!(await isModuleAccessAllowed(ASSET_MODULE_KEY, viewer))) redirect('/');
  const access = await resolveAssetAccess(viewer);
  if (!access) redirect('/');

  // ?tab=office: back from assigning to a room (components/hrRoomAssets.tsx).
  const { tab } = await searchParams;
  return <HrAssetsView initialTab={tab === 'office' && access.canManageRooms ? 'office' : 'employees'} canManageRooms={access.canManageRooms} isAdmin={access.isAdmin} canEditMaster={access.canEditMaster} fullAccess={access.fullAccess} handledDepartments={access.scope.all ? null : access.scope.assetDepartments} />;
}
