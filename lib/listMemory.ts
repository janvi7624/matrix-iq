'use client';

import { onFetchCacheClear } from './fetchCached';

/**
 * The last answer of a list screen, so coming back to it shows the list at
 * once instead of a skeleton. The screen ALWAYS asks the server again as well,
 * and replaces what it shows with the answer: this is a picture to look at
 * during that request, not a cache that saves one (lib/fetchCached.ts explains
 * why live lists are never cached).
 *
 * Kept in this tab's memory only, never written to disk. Forgotten at
 * sign-out, after MAX_AGE_MS, and whenever anything is saved from this tab
 * (lib/fetchDedupe.ts), so nobody sees their own change undone for a moment.
 *
 * Approval and payment queues must not use it: acting on a claim somebody else
 * has just decided is worse than a short wait.
 */
const MAX_AGE_MS = 10 * 60_000;
const MAX_LISTS = 30;

const lists = new Map<string, { value: unknown; at: number }>();
let generation = 0;

/** The last answer for this URL, or undefined. */
export function lastList<T>(url: string): T | undefined {
  const hit = lists.get(url);
  if (!hit) return undefined;
  const age = Date.now() - hit.at;
  if (age < 0 || age > MAX_AGE_MS) {
    lists.delete(url);
    return undefined;
  }
  return hit.value as T;
}

/** Take before sending a request, and hand to rememberList with its answer. */
export function listMark(): number {
  return generation;
}

/** Keeps an answer, unless something was saved or someone signed out while it was on its way. */
export function rememberList(url: string, value: unknown, mark: number): void {
  if (mark !== generation) return;
  lists.delete(url);
  lists.set(url, { value, at: Date.now() });
  if (lists.size > MAX_LISTS) lists.delete(lists.keys().next().value as string);
}

/** Forget every list. */
export function forgetLists(): void {
  generation += 1;
  lists.clear();
}

/** GET a list from the server, remembering the answer. Throws on a failed request, whose status is the message. */
export async function fetchList<T>(url: string): Promise<T> {
  const mark = listMark();
  const response = await fetch(url);
  if (!response.ok) {
    // Refused or gone: do not go on showing it next time.
    lists.delete(url);
    throw new Error(String(response.status));
  }
  const value = (await response.json()) as T;
  rememberList(url, value, mark);
  return value;
}

onFetchCacheClear(forgetLists);
