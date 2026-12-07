'use client';

import { useEffect, useState } from 'react';
import { AlertOctagon, AlertTriangle, Info, X } from 'lucide-react';
import styles from './announcementBanner.module.css';

// Platform announcements for the signed-in organization (GET
// /api/announcements — targeting and time windows are decided server-side,
// lib/platform/announcements.ts). Rendered at the top of AppShell /
// PartnerShell. Each banner can be dismissed; the dismissal is remembered in
// localStorage by announcement id, so it stays gone on this browser. Any
// failure (signed out, partner session, table missing) just shows nothing.

interface Announcement {
  id: string;
  title: string;
  body: string;
  level: 'info' | 'warning' | 'critical';
}

const STORAGE_KEY = 'mx.dismissedAnnouncements';
const MAX_REMEMBERED = 200;
const TTL_MS = 60_000;

// One request per minute per tab, however many pages are opened in between.
let pending: { at: number; promise: Promise<Announcement[]> } | null = null;

function fetchAnnouncements(): Promise<Announcement[]> {
  const now = Date.now();
  if (pending && now - pending.at < TTL_MS) return pending.promise;
  const promise = fetch('/api/announcements', { credentials: 'same-origin' })
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => (Array.isArray(data?.announcements) ? (data.announcements as Announcement[]) : []))
    .catch(() => []);
  pending = { at: now, promise };
  return promise;
}

function readDismissed(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function rememberDismissed(id: string): void {
  try {
    const next = [...readDismissed().filter((x) => x !== id), id].slice(-MAX_REMEMBERED);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // storage full / disabled: it just reappears next time
  }
}

function visible(list: Announcement[]): Announcement[] {
  const dismissed = new Set(readDismissed());
  return list.filter((a) => !dismissed.has(a.id));
}

const ICONS = { info: Info, warning: AlertTriangle, critical: AlertOctagon };

export default function AnnouncementBanner() {
  const [items, setItems] = useState<Announcement[]>([]);

  useEffect(() => {
    let alive = true;
    fetchAnnouncements().then((list) => {
      if (alive) setItems(visible(list));
    });
    return () => {
      alive = false;
    };
  }, []);

  if (items.length === 0) return null;

  function dismiss(id: string) {
    rememberDismissed(id);
    setItems((current) => current.filter((a) => a.id !== id));
  }

  return (
    <div className={styles.stack}>
      {items.map((a) => {
        const Icon = ICONS[a.level] || Info;
        return (
          <div key={a.id} className={`${styles.banner} ${styles[a.level] || styles.info}`} role={a.level === 'critical' ? 'alert' : 'status'}>
            <Icon size={18} className={styles.icon} aria-hidden />
            <div className={styles.text}>
              <strong>{a.title}</strong>
              {a.body && <p>{a.body}</p>}
            </div>
            <button type="button" className={styles.close} onClick={() => dismiss(a.id)} aria-label={`Dismiss “${a.title}”`}>
              <X size={16} aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}
