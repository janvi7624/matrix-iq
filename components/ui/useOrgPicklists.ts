'use client';

import { useEffect, useState } from 'react';
import type { OrgPicklists } from '@/lib/orgPicklists';

const EMPTY: OrgPicklists = { referrers: [], technicalTeam: [], salesTeam: [] };

// One fetch shared by every form on the page. A failed result isn't
// remembered, so opening the form again retries.
let cached: Promise<OrgPicklists | null> | null = null;

function load(): Promise<OrgPicklists | null> {
  if (!cached) {
    cached = fetch('/api/users/picklists')
      .then((r) => (r.ok ? (r.json() as Promise<OrgPicklists>) : null))
      .catch(() => null)
      .then((lists) => {
        if (!lists) cached = null;
        return lists;
      });
  }
  return cached;
}

/** The organization's own named people for pickers; empty lists until loaded. */
export function useOrgPicklists(): OrgPicklists & { loaded: boolean } {
  const [lists, setLists] = useState<OrgPicklists | null>(null);
  useEffect(() => {
    let cancelled = false;
    void load().then((l) => { if (!cancelled) setLists(l ?? EMPTY); });
    return () => { cancelled = true; };
  }, []);
  return { ...(lists ?? EMPTY), loaded: lists !== null };
}
