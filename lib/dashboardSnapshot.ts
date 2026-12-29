'use client';

// The main page's last figures, kept for this tab so that coming back to it
// shows them at once while the current ones load. They are always re-read
// straight away, and dropped if that fails, so an old figure is never left on
// screen as if it were current.
//
// Belongs to one person: keyed by user id, and cleared on sign-out and sign-in
// with the rest of the browser cache (lib/fetchCached.ts).

import { onFetchCacheClear } from './fetchCached';

const KEY = 'mx-dashboard-v1';
const MAX_AGE_MS = 10 * 60_000;

export type DashboardPart = 'main' | 'widgets' | 'health';
interface Saved {
  userId: string;
  parts: Partial<Record<DashboardPart, { at: number; data: unknown }>>;
}

function read(userId: string): Saved {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null') as Saved | null;
    if (saved?.userId === userId && saved.parts) return saved;
  } catch {
    // blocked or corrupt — start empty
  }
  return { userId, parts: {} };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the caller applies it exactly like the API's own answer
export function readDashboardSnapshot(userId: string, part: DashboardPart, now = Date.now()): any | null {
  const entry = read(userId).parts[part];
  return entry && now >= entry.at && now - entry.at < MAX_AGE_MS ? entry.data : null;
}

export function saveDashboardSnapshot(userId: string, part: DashboardPart, data: unknown, now = Date.now()): void {
  try {
    const saved = read(userId);
    if (data) saved.parts[part] = { at: now, data };
    else delete saved.parts[part];
    window.sessionStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // storage blocked or full — the page just loads without it
  }
}

export function clearDashboardSnapshot(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

onFetchCacheClear(clearDashboardSnapshot);
