import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import { findUserById } from '@/lib/userStore';
import { resolveIsPrivileged, isMarketingManager, isMarketingTeamMember } from '@/lib/permissions';
import MarketingRequestsView from '@/components/MarketingRequestsView';

// One marketing request as a full page — opened from the Marketing Requests
// board (it used to be a pop-up). Same access rules as the board itself: the
// request list API only returns requests this viewer may see.
export default async function MarketingRequestDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');

  const user = await findUserById(session.sub);
  if (!user) redirect('/login');

  const isPrivileged = await resolveIsPrivileged(user.role);
  const isReviewer = await isMarketingManager({ username: user.username, role: user.role, isPrivileged });
  const isTeamMember = await isMarketingTeamMember({ username: user.username });

  const { id } = await params;
  return (
    <MarketingRequestsView
      currentUser={{ id: user.id, username: user.username, role: user.role, isPrivileged }}
      isReviewer={isReviewer}
      isMarketingTeamMember={isTeamMember}
      detailId={id}
    />
  );
}
