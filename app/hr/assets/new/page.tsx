import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import { findUserById } from '@/lib/userStore';
import { resolveIsPrivileged } from '@/lib/permissions';
import { isModuleAccessAllowed } from '@/lib/moduleConfigStore';
import { ASSET_MODULE_KEY, resolveAssetAccess } from '@/lib/assetAccess';
import HrAssetAssignForm from '@/components/HrAssetAssignForm';

// Assign assets — its own page (like Add Expense), not a modal over the
// list. Same gate as app/hr/assets/page.tsx; ?employee=<id> pre-fills the
// employee the list was filtered to; ?for=office&room=<id> opens the Office
// half with that room picked.
export default async function NewHrAssetPage({ searchParams }: { searchParams: Promise<{ employee?: string; for?: string; room?: string }> }) {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');
  const user = await findUserById(session.sub);
  if (!user) redirect('/login');

  const viewer = { role: user.role, username: user.username, isPrivileged: await resolveIsPrivileged(user.role) };
  if (!(await isModuleAccessAllowed(ASSET_MODULE_KEY, viewer))) redirect('/');
  const access = await resolveAssetAccess(viewer);
  if (!access) redirect('/');

  const { employee, for: target, room } = await searchParams;
  return (
    <HrAssetAssignForm
      initialEmployeeId={typeof employee === 'string' ? employee : ''}
      canManageRooms={access.canManageRooms}
      initialTarget={target === 'office' && access.canManageRooms ? 'office' : 'employee'}
      initialRoomId={typeof room === 'string' ? room : ''}
    />
  );
}
