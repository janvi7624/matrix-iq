import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import { findUserById } from '@/lib/userStore';
import { canManageTrash } from '@/lib/trashRules';
import TrashView from '@/components/TrashView';
import AccessDenied from '@/components/AccessDenied';

// Trash / Deleted records — Admin + Super Admin. proxy.ts's blanket /admin
// gate also lets 'manager' through, so this page is tightened past it, with
// the same role list (lib/trashRules.ts TRASH_ROLES) its APIs check.
export default async function TrashPage() {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');

  const user = await findUserById(session.sub);
  if (!user) redirect('/login');

  if (!canManageTrash(user.role)) {
    return (
      <AccessDenied
        title="Trash is restricted"
        message="Only Super Admin and Admin accounts can restore or permanently delete records. Ask an Admin if something needs to come back."
      />
    );
  }

  return <TrashView />;
}
