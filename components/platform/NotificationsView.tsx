'use client';

import { useEffect, useState } from 'react';
import { Bell, CheckCheck, Mail } from 'lucide-react';
import { rememberTab, SubTabs, TabPanel, useLinkedTab, type SubTab } from '@/components/customization/parts';
import { useToast } from '@/components/ui/ToastProvider';
import type { NotificationEmail, PlatformNotification } from '@/lib/platform/notificationRules';
import NotificationEmails from './NotificationEmails';
import { fetchNotifications, markRead, NotificationItem, NOTIFICATIONS_CHANGED } from './notificationParts';
import { EmptyState, Section } from './ui';
import list from './notifications.module.css';
import styles from './platform.module.css';

export type NotificationsTab = 'all' | 'emails';

/** `emails` is null for a role that may not see or change the list. */
export default function NotificationsView({ initial, unread: initialUnread, emails, emailsOff, tab: initialTab }: {
  initial: { items: PlatformNotification[]; next: string | null };
  unread: number;
  emails: NotificationEmail[] | null;
  emailsOff: string | null;
  tab: NotificationsTab;
}) {
  const toast = useToast();
  const [tab, setTab] = useState<NotificationsTab>(emails ? initialTab : 'all');
  const [items, setItems] = useState(initial.items);
  const [next, setNext] = useState(initial.next);
  const [unread, setUnread] = useState(initialUnread);
  const [busy, setBusy] = useState<'older' | 'read' | null>(null);
  useLinkedTab((linked) => setTab(emails && linked === 'emails' ? 'emails' : 'all'));

  // Coming back with the browser's Back button shows the page as it was first
  // loaded: ask again, so what was read since doesn't look unread.
  useEffect(() => {
    let here = true;
    void fetchNotifications().then((page) => {
      if (!here || !page) return;
      setItems(page.items);
      setNext(page.next);
      setUnread(page.unread);
    });
    return () => { here = false; };
  }, []);

  const changed = () => window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));

  async function open(item: PlatformNotification) {
    if (item.read) return;
    setItems((rows) => rows.map((n) => (n.id === item.id ? { ...n, read: true } : n)));
    const left = await markRead({ id: item.id });
    if (left === null) return;
    setUnread(left);
    changed();
  }

  async function readAll() {
    if (!items.length) return;
    setBusy('read');
    const left = await markRead({ upTo: items[0].id });
    setBusy(null);
    if (left === null) return toast.error('Could not mark them as read. Please try again.');
    setItems((rows) => rows.map((n) => ({ ...n, read: true })));
    setUnread(left);
    changed();
  }

  async function older() {
    setBusy('older');
    const page = await fetchNotifications(`?before=${next}`);
    setBusy(null);
    if (!page) return toast.error('Could not load older notifications. Please try again.');
    setItems((rows) => [...rows, ...page.items]);
    setNext(page.next);
  }

  const notifications = (
    <Section
      icon={Bell}
      title="Notifications"
      description="Requests, messages and decisions from organizations, and services that have ended."
      flush
      actions={unread > 0 && <button type="button" className={styles.secondary} onClick={readAll} disabled={busy !== null}><CheckCheck size={16} aria-hidden="true" /> {busy === 'read' ? 'Marking…' : 'Mark all as read'}</button>}
    >
      {items.length === 0 ? (
        <EmptyState icon={Bell} title="No notifications yet" text="They appear here as soon as an organization or a website visitor sends something." />
      ) : (
        <div className={list.page}>{items.map((item) => <NotificationItem key={item.id} item={item} onOpen={open} />)}</div>
      )}
      {next && <div className={list.more}><button type="button" className={styles.secondary} onClick={older} disabled={busy !== null}>{busy === 'older' ? 'Loading…' : 'Show older'}</button></div>}
    </Section>
  );
  if (!emails) return notifications;

  const tabs: SubTab<NotificationsTab>[] = [
    { key: 'all', label: 'Notifications', icon: Bell, count: unread },
    { key: 'emails', label: 'Emails', icon: Mail }
  ];
  return (
    <>
      <SubTabs id="notifications" label="Notifications" tabs={tabs} value={tab} onChange={(key) => { setTab(key); rememberTab(key); }} />
      <TabPanel id="notifications" tab="all" active={tab}>{notifications}</TabPanel>
      <TabPanel id="notifications" tab="emails" active={tab}><NotificationEmails initial={emails} off={emailsOff} /></TabPanel>
    </>
  );
}
