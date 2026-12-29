'use client';

// Session-scoped store for the app chrome's own data: the sidebar payload
// (modules, viewer, nav badges) and the viewer's Quick Actions.
//
// Before this, every page rendered its own AppShell, so the Sidebar,
// PortalHeader and GlobalSearch remounted on EVERY navigation and each one
// re-requested its data: /api/sidebar (a heavy endpoint that lists leads,
// marketing, travel, demo and back-office rows just to count badges),
// /api/profile/quick-actions, /api/modules (header breadcrumb) and
// /api/auth/me (search). A page change should only load that page's data.
//
// Now the chrome data is fetched once and reused:
//   - in memory across client-side navigations,
//   - in sessionStorage across a full reload of the same tab,
//   - concurrent callers share one in-flight request,
//   - cleared on sign-out (via clearFetchCache) and on a successful login,
//     so one person's menu can never be shown to the next.
// The sidebar is re-requested in the background after a full reload and once
// it is SIDEBAR_FRESH_MS old (on the next page change), so a module switched
// off for the organization leaves an open tab without signing out.
// Call refreshShellData() after a change that should be reflected in the
// menu straight away (e.g. Module Manager saving visibility).

import { useSyncExternalStore } from 'react';
import type { ModuleConfigRecord, UserRole } from './types';
import type { OrgBranding } from './orgBrandingShared';
import { onFetchCacheClear } from './fetchCached';
// Loaded for its sign-out hook only: every page has the shell, so the main
// page's saved figures are cleared whichever page someone signs out from.
import './dashboardSnapshot';

export interface ShellViewer {
  name: string;
  username: string;
  role: UserRole;
  department?: string;
  designation?: string;
  isPartner?: boolean;
  isPrivileged?: boolean;
}

export interface SidebarPayload {
  modules: ModuleConfigRecord[];
  viewer: ShellViewer | null;
  badges: Record<string, number>;
  /** Paths of features this viewer's department may not open (lib/modulePathGate.ts). */
  blockedPaths?: string[];
  /**
   * The signed-in organization's branding (lib/orgBranding.ts) — header logo,
   * name, and the letterhead the browser-built PDFs/Excel files print. Rides
   * on the sidebar payload because that is already fetched once per login;
   * a separate request per page would cost more than the few hundred bytes.
   */
  branding: OrgBranding | null;
}

export interface QuickActionsPayload {
  keys: string[];
  max: number | null;
}

interface ShellState {
  sidebar: SidebarPayload | null;
  /** True once the sidebar request has finished (even if it failed). */
  sidebarSettled: boolean;
  quick: QuickActionsPayload | null;
  /**
   * The last branding this browser saw for this address (localStorage, so it
   * survives a new tab and sign-out). Shown until /api/sidebar answers, so a
   * fresh tab paints the right logo at once instead of a blank or another
   * organization's. Never authoritative — the sidebar payload replaces it.
   */
  lastBranding: OrgBranding | null;
}

// Bump the version when a release changes the menu (a new module, a module
// moved to another section): every open tab then drops its saved menu and
// fetches the new one, instead of showing the old menu until sign-out.
// v2: PO Register added under Operations.
// v3: the payload carries the organization's branding.
const STORAGE_KEY = 'mx-shell-data-v3';
// Per origin, and every organization has its own address, so this is in
// practice one organization's branding.
const BRANDING_KEY = 'mx-org-branding';

let state: ShellState = { sidebar: null, sidebarSettled: false, quick: null, lastBranding: null };
let sidebarInflight: Promise<SidebarPayload | null> | null = null;
let quickInflight: Promise<QuickActionsPayload | null> | null = null;
/** Bumped on clear so a request that left before sign-out can't store its answer afterwards. */
let generation = 0;
const SIDEBAR_FRESH_MS = 60_000;
/** When this page last requested the sidebar; 0 = not since it was loaded. */
let sidebarRequestedAt = 0;
let hydrated = false;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function persist() {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ sidebar: state.sidebar, quick: state.quick }));
  } catch {
    // storage blocked/full — memory cache still works
  }
}

function readLastBranding(): OrgBranding | null {
  try {
    const raw = window.localStorage.getItem(BRANDING_KEY);
    return raw ? (JSON.parse(raw) as OrgBranding) : null;
  } catch {
    return null;
  }
}

/** Remember the organization's branding for the next tab (see ShellState.lastBranding). */
export function rememberOrgBranding(branding: OrgBranding | null) {
  if (!branding || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BRANDING_KEY, JSON.stringify(branding));
  } catch {
    // storage blocked — the sidebar payload still carries it
  }
  hydrate();
  if (JSON.stringify(state.lastBranding) !== JSON.stringify(branding)) {
    state = { ...state, lastBranding: branding };
    emit();
  }
}

function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  state = { ...state, lastBranding: readLastBranding() };
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { sidebar?: SidebarPayload | null; quick?: QuickActionsPayload | null };
    state = {
      ...state,
      sidebar: parsed.sidebar ?? null,
      sidebarSettled: Boolean(parsed.sidebar),
      quick: parsed.quick ?? null
    };
  } catch {
    // corrupt entry — ignore, it is refetched
  }
}

function setState(patch: Partial<ShellState>) {
  state = { ...state, ...patch };
  persist();
  emit();
}

/** Loads /api/sidebar. A saved payload is returned at once; an old one is also re-requested in the background. */
export function loadSidebarData(): Promise<SidebarPayload | null> {
  hydrate();
  if (state.sidebar) {
    if (!sidebarInflight && Date.now() - sidebarRequestedAt >= SIDEBAR_FRESH_MS) void requestSidebar();
    return Promise.resolve(state.sidebar);
  }
  return sidebarInflight ?? requestSidebar();
}

function requestSidebar(): Promise<SidebarPayload | null> {
  const gen = generation;
  sidebarRequestedAt = Date.now();
  sidebarInflight = fetch('/api/sidebar')
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (gen !== generation) return null;
      const payload: SidebarPayload | null = data
        ? { modules: data.modules ?? [], viewer: data.viewer ?? null, badges: data.badges ?? {}, blockedPaths: data.blockedPaths ?? [], branding: data.branding ?? null }
        : null;
      // A failed background refresh keeps the menu already shown.
      if (!payload && state.sidebar) return state.sidebar;
      // A failure is never cached, so the next mount retries.
      setState({ sidebar: payload, sidebarSettled: true });
      if (payload?.branding) rememberOrgBranding(payload.branding);
      return payload;
    })
    .catch(() => {
      if (gen === generation) setState({ sidebarSettled: true });
      return null;
    })
    .finally(() => {
      if (gen === generation) sidebarInflight = null;
    });
  return sidebarInflight;
}

/** Loads the viewer's Quick Actions once per login. */
export function loadQuickActions(): Promise<QuickActionsPayload | null> {
  hydrate();
  if (state.quick) return Promise.resolve(state.quick);
  if (quickInflight) return quickInflight;
  const gen = generation;
  quickInflight = fetch('/api/profile/quick-actions')
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (gen !== generation || !data) return null;
      const payload: QuickActionsPayload = {
        keys: Array.isArray(data.keys) ? data.keys : [],
        max: typeof data.max === 'number' ? data.max : null
      };
      setState({ quick: payload });
      return payload;
    })
    .catch(() => null)
    .finally(() => {
      if (gen === generation) quickInflight = null;
    });
  return quickInflight;
}

/** Record a saved Quick Actions choice without refetching. */
export function setQuickActionKeys(keys: string[]) {
  hydrate();
  setState({ quick: { keys, max: state.quick?.max ?? null } });
}

/** Drop the cached sidebar so the next load re-requests it (e.g. after Module Manager changes visibility). */
export function refreshShellData(): Promise<SidebarPayload | null> {
  hydrate();
  generation += 1;
  sidebarInflight = null;
  state = { ...state, sidebar: null, sidebarSettled: false };
  return loadSidebarData();
}

/** Forget everything — sign-out and sign-in both call this. */
export function clearShellData() {
  generation += 1;
  sidebarInflight = null;
  quickInflight = null;
  // lastBranding is kept: it belongs to the address, not to the person, and
  // the login page shows the same organization's branding anyway.
  state = { sidebar: null, sidebarSettled: false, quick: null, lastBranding: state.lastBranding };
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  emit();
}

// Every sign-out path already calls clearFetchCache(); hook into it so none
// of them can forget the chrome data.
onFetchCacheClear(clearShellData);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): ShellState {
  hydrate();
  return state;
}

const SERVER_SNAPSHOT: ShellState = { sidebar: null, sidebarSettled: false, quick: null, lastBranding: null };
function getServerSnapshot(): ShellState {
  return SERVER_SNAPSHOT;
}

/** React binding: the current chrome data, re-rendering when it loads or clears. */
export function useShellData(): ShellState {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/**
 * The signed-in organization's branding for the chrome and the browser-built
 * documents: the sidebar payload's once it has loaded, the last one this
 * browser saw until then, null if neither is known yet.
 */
export function useOrgBranding(): OrgBranding | null {
  const shell = useShellData();
  return shell.sidebar?.branding ?? shell.lastBranding;
}
