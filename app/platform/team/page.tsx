import { redirect } from 'next/navigation';
import { Users as PageGlyph } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { listTeam, PLATFORM_ROLE_LABEL } from '@/lib/platform/team';
import TeamView from '@/components/platform/TeamView';
import styles from '@/components/platform/platform.module.css';

export default async function PlatformTeamPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  return (
    <>
      <div className={styles.pageHeadMain}>
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
      <div>
        <h1 className={styles.title}>Platform team</h1>
        <p className={styles.sub}>Who can sign in to this panel, and what they can do. Only owners can change the team.</p>
      </div>
      </div>
      <TeamView team={await listTeam()} meId={viewer.id} canManage={platformCan(viewer, 'manageTeam')} roleHelp={PLATFORM_ROLE_LABEL} />
    </>
  );
}
