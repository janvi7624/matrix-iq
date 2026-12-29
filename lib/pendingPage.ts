'use client';

import { useSyncExternalStore } from 'react';

/**
 * The page a clicked link is still loading, so the page being left can show
 * the next one's outline (components/AppShell.tsx).
 *
 * Not loading.tsx: React keeps a loading screen up for at least 300 ms once it
 * has appeared, which made pages that answer in 100 ms arrive later than with
 * no outline at all (measured 2026-12-29: 280 ms became 500 ms).
 */

/** A page that answers sooner than this is simply shown. */
export const OUTLINE_AFTER_MS = 100;

let current: { path: string; owner: object } | null = null;
const listeners = new Set<() => void>();

function set(next: typeof current) {
  if (next === current) return;
  current = next;
  for (const l of listeners) l();
}

/** Called while a link's page is on its way. Returns what ends it: arrived, cancelled or replaced by another click. */
export function pageLoading(path: string): () => void {
  const owner = {};
  const timer = setTimeout(() => set({ path, owner }), OUTLINE_AFTER_MS);
  return () => {
    clearTimeout(timer);
    // A later click may have taken over; only its own end clears that one.
    if (current?.owner === owner) set(null);
  };
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The path being loaded, or null. */
export function pendingPage(): string | null {
  return current?.path ?? null;
}

export function usePendingPage(): string | null {
  return useSyncExternalStore(subscribe, pendingPage, () => null);
}
