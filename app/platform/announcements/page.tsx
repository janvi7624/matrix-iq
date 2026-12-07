import { redirect } from 'next/navigation';
import { Megaphone as PageGlyph } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { listOrganizations } from '@/lib/platform/store';
import { PLAN_OPTIONS } from '@/lib/platform/plans';
import { listAnnouncements } from '@/lib/platform/announcements';
import AnnouncementManager from '@/components/platform/AnnouncementManager';
import styles from '@/components/platform/platform.module.css';

// Messages shown as a banner inside organizations' apps
// (components/AnnouncementBanner.tsx) — to everyone, to some plans, or to
// chosen organizations, within an optional time window.
export default async function PlatformAnnouncementsPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const [announcements, orgs] = await Promise.all([listAnnouncements().catch(() => null), listOrganizations()]);
  return (
    <>
      <div className={styles.pageHeadMain}>
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
      <div>
        <h1 className={styles.title}>Announcements</h1>
        <p className={styles.sub}>Banners shown at the top of every page in the organizations you target. People can dismiss each one.</p>
      </div>
      </div>
      {announcements === null ? (
        <section className={styles.card}>
          <p className={styles.error}>Announcements could not be loaded. Has migration 20261207140000 been run?</p>
        </section>
      ) : (
        <AnnouncementManager
          initial={announcements}
          organizations={orgs.map((o) => ({ id: o.id, name: o.name }))}
          plans={PLAN_OPTIONS}
          canManage={platformCan(viewer, 'manageAnnouncements')}
        />
      )}
    </>
  );
}
