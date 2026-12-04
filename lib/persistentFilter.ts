'use client';

import { Dispatch, SetStateAction, useCallback, useState, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';

// List filters that survive a round trip.
//
// A filter picked on a list page stays picked through everything done inside
// that module — opening a record and coming Back, saving a form, a refresh —
// and is wiped the moment the user opens a DIFFERENT module (or goes back to
// the Dashboard). Stored in localStorage as
//
//   mx-filter:<unique id>  →  { "m": "<module>", "v": <value> }
//
// where <module> is the route's module root (filterModuleOf below). Every
// route change runs syncFilterModule: when the module root differs from the
// last one seen, every stored filter that belongs to another module is
// deleted. So "projects" keeps its filters across /projects ⇄ /projects/123,
// but /projects → /leads → /projects starts clean.
//
// Usage — a drop-in for useState on a filter:
//
//   const [fStatus, setFStatus] = usePersistentFilter<ProjectStatus[]>('projects.list.status', []);
//
// Ids must be unique app-wide: "<module>.<view>.<filter>". Values must be
// JSON-serialisable (strings, numbers, booleans, arrays, plain objects).

const PREFIX = 'mx-filter:';
const MODULE_KEY = 'mx-filter-module';

// Route prefixes that group several separate modules: /admin/users and
// /admin/roles are different modules, so their root is two segments deep.
const GROUPED_PREFIXES = new Set(['admin', 'hr', 'tms', 'partner', 'accounts']);

export function filterModuleOf(pathname: string): string {
  const segs = (pathname || '/').split('/').filter(Boolean);
  if (!segs.length) return '/';
  if (GROUPED_PREFIXES.has(segs[0]) && segs[1]) return `${segs[0]}/${segs[1]}`;
  return segs[0];
}

interface Entry {
  m: string;
  v: unknown;
}

const listeners = new Set<() => void>();
// Mirror of every write, so filters still work for the current page view
// when localStorage is blocked (private mode, quota) — just not across reloads.
const memory = new Map<string, Entry>();
const parsedCache = new Map<string, { raw: string; entry: Entry | null }>();

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readEntry(key: string): Entry | null {
  const ls = storage();
  if (!ls) return memory.get(key) ?? null;
  let raw: string | null = null;
  try {
    raw = ls.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
  if (raw === null) return memory.get(key) ?? null;
  const cached = parsedCache.get(key);
  if (cached && cached.raw === raw) return cached.entry;
  let entry: Entry | null = null;
  try {
    const parsed = JSON.parse(raw) as Entry;
    entry = parsed && typeof parsed === 'object' && 'm' in parsed ? parsed : null;
  } catch {
    entry = null;
  }
  parsedCache.set(key, { raw, entry });
  return entry;
}

function emit() {
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Called on every render of the app shells and of every persistent filter
 * (idempotent — a no-op unless the module changed). Deletes stored filters
 * that belong to any module other than the one at `pathname`.
 */
export function syncFilterModule(pathname: string | null | undefined): void {
  const ls = storage();
  if (!ls || !pathname) return;
  const mod = filterModuleOf(pathname);
  for (const [k, e] of memory) if (e.m !== mod) memory.delete(k);
  try {
    if (ls.getItem(MODULE_KEY) === mod) return;
    const drop: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (!k || !k.startsWith(PREFIX)) continue;
      const entry = readEntry(k);
      if (!entry || entry.m !== mod) drop.push(k);
    }
    drop.forEach((k) => ls.removeItem(k));
    ls.setItem(MODULE_KEY, mod);
  } catch {
    // Storage blocked/full — filters just won't persist.
  }
  parsedCache.clear();
}

/** Clears every stored filter for the current module (e.g. a "Clear all" button can call this too, though resetting each filter works as well). */
export function clearModuleFilters(pathname: string): void {
  const ls = storage();
  if (!ls) return;
  const mod = filterModuleOf(pathname);
  try {
    const drop: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k && k.startsWith(PREFIX) && readEntry(k)?.m === mod) drop.push(k);
    }
    drop.forEach((k) => ls.removeItem(k));
  } catch {
    /* ignore */
  }
  for (const [k, e] of memory) if (e.m === mod) memory.delete(k);
  parsedCache.clear();
  emit();
}

export function usePersistentFilter<T>(id: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const pathname = usePathname() || '/';
  // Captured once, like useState's initial value — keeps the fallback
  // reference stable so useSyncExternalStore never sees a "new" snapshot.
  const [fallback] = useState(initial);
  const mod = filterModuleOf(pathname);
  syncFilterModule(pathname);
  const key = PREFIX + id;

  const getSnapshot = useCallback((): T => {
    const entry = readEntry(key);
    return entry && entry.m === mod ? (entry.v as T) : fallback;
  }, [key, mod, fallback]);
  // Server render and hydration use the default; the stored value takes over
  // right after (and immediately on client-side navigation).
  const getServerSnapshot = useCallback((): T => fallback, [fallback]);
  const value = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setValue = useCallback<Dispatch<SetStateAction<T>>>(
    (next) => {
      const entry = readEntry(key);
      const current = entry && entry.m === mod ? (entry.v as T) : fallback;
      const resolved = typeof next === 'function' ? (next as (prev: T) => T)(current) : next;
      const nextEntry: Entry = { m: mod, v: resolved === undefined ? null : resolved };
      memory.set(key, nextEntry);
      const ls = storage();
      if (ls) {
        try {
          ls.setItem(key, JSON.stringify(nextEntry));
        } catch {
          /* ignore */
        }
      }
      emit();
    },
    [key, mod, fallback]
  );

  return [value, setValue];
}
