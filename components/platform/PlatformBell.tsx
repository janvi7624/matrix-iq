'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { SkeletonList } from '@/components/ui/Skeleton';
import type { PlatformNotification } from '@/lib/platform/notificationRules';
import { fetchNotifications, markRead, NotificationItem, NOTIFICATIONS_CHANGED } from './notificationParts';
import styles from './notifications.module.css';

const POLL_MS = 60_000;

/** The bell in the top strip: how many are unread, and the newest few. */
export default function PlatformBell({ initialUnread }: { initialUnread: number }) {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(initialUnread);
  const [items, setItems] = useState<PlatformNotification[] | null>(null);
  const [failed, setFailed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    const page = await fetchNotifications('?limit=8');
    setFailed(!page);
    if (!page) return;
    setItems(page.items);
    setUnread(page.unread);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    window.addEventListener(NOTIFICATIONS_CHANGED, load);
    return () => {
      clearInterval(timer);
      window.removeEventListener(NOTIFICATIONS_CHANGED, load);
    };
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  function toggle() {
    if (!open) void load();
    setOpen(!open);
  }

  async function read(item: PlatformNotification) {
    setOpen(false);
    if (item.read) return;
    setItems((list) => list && list.map((n) => (n.id === item.id ? { ...n, read: true } : n)));
    const left = await markRead({ id: item.id });
    if (left !== null) setUnread(left);
  }

  return (
    <div ref={root} className={styles.bell}>
      <button ref={button} type="button" className={styles.bellButton} onClick={toggle} aria-expanded={open} aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
        <Bell size={18} aria-hidden="true" />
        {unread > 0 && <span className={styles.badge} aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className={styles.panel}>
          <div className={styles.panelHead}>
            <strong>Notifications</strong>
            <span>{unread ? `${unread} unread` : 'All read'}</span>
          </div>
          <div className={styles.panelList}>
            {items === null ? (
              failed ? <p className={styles.none}>Notifications could not be loaded. Close this and try again.</p> : <SkeletonList rows={4} avatar={false} boxed={false} />
            ) : items.length === 0 ? (
              <p className={styles.none}>Nothing yet. New requests and messages from organizations appear here.</p>
            ) : (
              items.map((item) => <NotificationItem key={item.id} item={item} onOpen={read} />)
            )}
          </div>
          <Link href="/platform/notifications" className={styles.all} onClick={() => setOpen(false)}>See all notifications</Link>
        </div>
      )}
    </div>
  );
}
