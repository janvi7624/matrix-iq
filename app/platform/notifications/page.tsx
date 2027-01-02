import { redirect } from 'next/navigation';
import { Bell } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { countUnreadNotifications, emailsOffReason, listNotificationEmails, listNotifications } from '@/lib/platform/notifications';
import NotificationsView from '@/components/platform/NotificationsView';
import { PageHeader } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';

// What organizations and website visitors sent us, and (owners and admins)
// the addresses that are emailed about it (?tab=emails).
export default async function PlatformNotificationsPage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const canManage = platformCan(viewer, 'manageNotificationEmails');
  const [{ tab }, page, unread, emails] = await Promise.all([
    searchParams,
    listNotifications(viewer.id).catch(() => null),
    countUnreadNotifications(viewer.id),
    canManage ? listNotificationEmails().catch(() => []) : null
  ]);
  return (
    <>
      <PageHeader
        icon={Bell}
        title="Notifications"
        description={canManage ? 'What needs the Platform team’s attention, and who is emailed about it.' : 'What needs the Platform team’s attention.'}
      />
      {page === null ? (
        <section className={styles.card}>
          <p className={styles.error}>Notifications could not be loaded. Has migration 20270114100000 been run?</p>
        </section>
      ) : (
        // A new key when something arrived since: "See all" on this page then shows it.
        <NotificationsView key={page.items[0]?.id ?? 'none'} initial={page} unread={unread} emails={emails} emailsOff={canManage ? emailsOffReason() : null} tab={tab === 'emails' ? 'emails' : 'all'} />
      )}
    </>
  );
}
