import type { Metadata } from 'next';
import { getPlatformViewerFromCookies } from '@/lib/platform/viewer';
import PlatformSidebar from '@/components/platform/PlatformSidebar';
import { countNewQuoteRequests } from '@/lib/platform/quoteRequestStore';
import { countNewCustomizations } from '@/lib/platform/customizationStore';
import { countUnreadNotifications } from '@/lib/platform/notifications';
import PlatformBell from '@/components/platform/PlatformBell';
import PlatformLogoutButton from '@/components/platform/PlatformLogoutButton';
import StepUpDialog from '@/components/platform/StepUpDialog';
import { Avatar } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';

export const metadata: Metadata = { title: { absolute: 'MatrixIQ Platform' }, robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

// The Platform panel's frame: left sidebar + top strip. Signed out (the login
// page) it renders the page alone. Access itself is enforced by proxy.ts and
// by each page/API re-checking the viewer.
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) return <>{children}</>;
  const name = viewer.name || viewer.email;
  // Badges on "Subscription requests" and "Customizations": requests nobody has started on (0 if the table is missing).
  const [quoteRequests, customizations, unread] = await Promise.all([countNewQuoteRequests(), countNewCustomizations(), countUnreadNotifications(viewer.id)]);
  return (
    <div className={styles.frame}>
      <PlatformSidebar counts={{ quoteRequests, customizations }} />
      <div className={styles.frameMain}>
        <header className={styles.topStrip}>
          <PlatformBell initialUnread={unread} />
          <div className={styles.topUser}>
            <Avatar name={name} />
            <div>
              <strong>{name}</strong>
              <span className={styles.muted}>{viewer.email}</span>
            </div>
            <span className={styles.rolePill}>{viewer.role}</span>
          </div>
          <PlatformLogoutButton />
        </header>
        <main className={styles.main}>{children}</main>
        <StepUpDialog />
      </div>
    </div>
  );
}
