import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import { findUserById } from '@/lib/userStore';
import { resolveIsPrivileged } from '@/lib/permissions';
import { canUsePoRegister } from '@/lib/poRegisterGuard';
import PoRegisterView from '@/components/PoRegisterView';

export default async function PoRegisterPage() {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');
  const user = await findUserById(session.sub);
  if (!user) redirect('/login');
  const isPrivileged = await resolveIsPrivileged(user.role);
  if (!(await canUsePoRegister({ role: user.role, username: user.username, isPrivileged }))) redirect('/');
  return <PoRegisterView currentUserName={user.name || user.username} />;
}
