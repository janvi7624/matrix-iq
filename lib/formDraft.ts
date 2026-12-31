'use client';

// Auto-saved copies of half-finished forms, so leaving a page by mistake does
// not lose what was typed.
//
// Kept in this browser only (localStorage), one entry per person + form:
//
//   mx-draft:<user id>:<form>:<slot>  →  { "at": …, "exp": …, "v": <data> }
//
// Private by design: nothing here is ever sent to the server. That matters for
// the daily report, where a SERVER draft is filed on its own at the deadline
// (lib/dailyReportScheduler.ts) — half-typed text must never go that way.
//
// Not cleared on sign-out: a session timing out mid-form is one of the ways
// work gets lost. The user id in the key keeps people on a shared PC apart.

import { useCallback, useEffect, useRef, useState } from 'react';

const PREFIX = 'mx-draft:';
const SAVE_DELAY_MS = 500;
const DAY_MS = 24 * 60 * 60_000;

export interface StoredDraft<T> {
  at: number;
  data: T;
}
interface Entry {
  at: number;
  exp: number;
  v: unknown;
}

export function draftKey(userId: string, form: string, slot: string): string {
  return `${PREFIX}${userId}:${form}:${slot}`;
}

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

// Sets are the one non-JSON value the forms hold (the AI estimator's ticks).
export function encodeDraft(value: unknown): string {
  return JSON.stringify(value, (_key, v) => (v instanceof Set ? { $set: [...v] } : v));
}
export function decodeDraft(raw: string): unknown {
  return JSON.parse(raw, (_key, v) => (v && typeof v === 'object' && Array.isArray(v.$set) ? new Set(v.$set) : v));
}

function parseEntry(raw: string | null, now: number): Entry | null {
  if (!raw) return null;
  try {
    const entry = decodeDraft(raw) as Entry | null;
    return entry && typeof entry.at === 'number' && entry.exp > now && entry.v !== undefined ? entry : null;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();
let version = 0;
function changed() {
  version += 1;
  listeners.forEach((l) => l());
}
/** For useSyncExternalStore: re-read the drafts when any is written or removed. */
export function subscribeDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const draftsVersion = () => version;

export function readDraft<T>(key: string, now = Date.now()): StoredDraft<T> | null {
  try {
    const entry = parseEntry(storage()?.getItem(key) ?? null, now);
    return entry ? { at: entry.at, data: entry.v as T } : null;
  } catch {
    return null;
  }
}

/** Returns when it was saved, or null if the browser refused (storage blocked or full). */
export function writeDraft(key: string, data: unknown, keepDays: number, now = Date.now()): number | null {
  const ls = storage();
  if (!ls) return null;
  try {
    // Opening a draft without changing it must not make it look newer.
    const existing = parseEntry(ls.getItem(key), now);
    if (existing && encodeDraft(existing.v) === encodeDraft(data)) return existing.at;
    pruneDrafts(now);
    ls.setItem(key, encodeDraft({ at: now, exp: now + keepDays * DAY_MS, v: data }));
    changed();
    return now;
  } catch {
    return null;
  }
}

export function removeDraft(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    // ignore
  }
  changed();
}

function keysWith(prefix: string): string[] {
  const ls = storage();
  const keys: string[] = [];
  for (let i = 0; ls && i < ls.length; i++) {
    const key = ls.key(i);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  return keys;
}

function pruneDrafts(now: number): void {
  for (const key of keysWith(PREFIX)) {
    if (!parseEntry(storage()!.getItem(key), now)) storage()!.removeItem(key);
  }
}

/** One person's drafts of one form, newest first. */
export function listDrafts<T>(userId: string, form: string, now = Date.now()): (StoredDraft<T> & { slot: string })[] {
  const prefix = draftKey(userId, form, '');
  try {
    return keysWith(prefix)
      .flatMap((key) => {
        const draft = readDraft<T>(key, now);
        return draft ? [{ ...draft, slot: key.slice(prefix.length) }] : [];
      })
      .sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

/** "3:40 pm" today, "30 Dec, 3:40 pm" otherwise. */
export function formatDraftTime(at: number, now = Date.now()): string {
  const when = new Date(at);
  const time = when.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
  return when.toDateString() === new Date(now).toDateString()
    ? time
    : `${when.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${time}`;
}

/**
 * Keeps `data` saved under `key` while `active`: shortly after the last change,
 * and at once when the page is left, hidden or reloaded.
 *
 * It never removes a draft on its own — call discard() when the form has been
 * saved for real or the user throws the work away.
 */
export function useDraftAutosave(key: string | null, data: unknown, active: boolean, keepDays: number) {
  const pending = useRef<{ key: string; data: unknown } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [saved, setSaved] = useState<{ key: string; at: number } | null>(null);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const next = pending.current;
    pending.current = null;
    if (!next) return;
    const at = writeDraft(next.key, next.data, keepDays);
    setSaved(at ? { key: next.key, at } : null);
  }, [keepDays]);

  useEffect(() => {
    // Moved on to another form (another date, another person): finish the old one.
    if (pending.current && pending.current.key !== key) flush();
    clearTimeout(timer.current);
    pending.current = key && active ? { key, data } : null;
    if (pending.current) timer.current = setTimeout(flush, SAVE_DELAY_MS);
  }, [key, data, active, flush]);

  useEffect(() => {
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', flush);
      flush();
    };
  }, [flush]);

  const discard = useCallback(() => {
    clearTimeout(timer.current);
    pending.current = null;
    if (key) removeDraft(key);
    setSaved(null);
  }, [key]);

  return { savedAt: saved && saved.key === key ? saved.at : null, discard, flush };
}
