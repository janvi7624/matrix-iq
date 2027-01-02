'use client';

import { CalendarX2, FileQuestion, Hammer, MessageSquare, PowerOff, UserCheck, type LucideIcon } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import type { NotificationKind, PlatformNotification } from '@/lib/platform/notificationRules';
import { formatMoment } from '@/lib/platform/customizationGuide';
import styles from './notifications.module.css';

// Shared by the bell and the Notifications page.

const KIND: Record<NotificationKind, { icon: LucideIcon; tone: string }> = {
  subscription_request: { icon: FileQuestion, tone: styles.blue },
  customization_request: { icon: Hammer, tone: styles.violet },
  customization_message: { icon: MessageSquare, tone: styles.slate },
  customization_decision: { icon: UserCheck, tone: styles.green },
  service_ended: { icon: CalendarX2, tone: styles.amber },
  service_stopped: { icon: PowerOff, tone: styles.red }
};

/** Something was read on the page: the bell counts again. */
export const NOTIFICATIONS_CHANGED = 'platform-notifications-changed';

export interface NotificationsPage {
  items: PlatformNotification[];
  next: string | null;
  unread: number;
}

export async function fetchNotifications(query = ''): Promise<NotificationsPage | null> {
  const response = await fetch(`/api/platform/notifications${query}`).catch(() => null);
  return response?.ok ? ((await response.json()) as NotificationsPage) : null;
}

/** Marks one ({ id }) or everything up to one ({ upTo }) as read. The unread count after it, or null when it failed. */
export async function markRead(body: { id: string } | { upTo: string }): Promise<number | null> {
  // keepalive: opening a notification leaves this page while the request is on its way.
  const response = await fetch('/api/platform/notifications', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true }).catch(() => null);
  return response?.ok ? ((await response.json()) as { unread: number }).unread : null;
}

export function NotificationItem({ item, onOpen }: { item: PlatformNotification; onOpen: (item: PlatformNotification) => void }) {
  const { icon: Icon, tone } = KIND[item.kind] ?? { icon: MessageSquare, tone: styles.slate };
  return (
    <Link href={item.link || '/platform/notifications'} className={`${styles.item} ${item.read ? '' : styles.unread}`} onClick={() => onOpen(item)}>
      <span className={`${styles.icon} ${tone}`} aria-hidden="true"><Icon size={17} /></span>
      <span className={styles.text}>
        <span className={styles.title}>{!item.read && <span className="mx-sr-only">Unread: </span>}{item.title}</span>
        <span className={styles.body}>{item.body}</span>
        <span className={styles.time}>{formatMoment(item.createdAt)}</span>
      </span>
      {!item.read && <span className={styles.dot} aria-hidden="true" />}
    </Link>
  );
}
