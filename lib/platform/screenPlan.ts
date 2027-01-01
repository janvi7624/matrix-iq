import { CORE_NAV_KEYS, moduleForNavKey, moduleIsLive, type ModuleDefinition } from '../moduleCatalog';

// An organization's screens laid out like NANTA's own menu (HR, Sales, TMS…),
// for Platform → Organization → Modules and "Add organization".
//
// The Module Master's modules stay the unit plans, prices and access are based
// on; here each screen just knows which module it belongs to. A module is on
// when any of its screens is on.
//
// Pure and client-safe: the page and the server work the result out with the
// same functions. The database side is lib/platform/orgScreens.ts.

/**
 * What a screen can't work without. Taken from the code of each screen: a
 * demo, site visit, quotation or interior design is refused without a project;
 * billing and back office only list projects; TMS tasks, BOM and procurement
 * are created on a TMS project; a partner's request lands on the matching
 * staff screen. Nice-to-have links are not listed.
 */
export const SCREEN_REQUIRES: Record<string, readonly string[]> = {
  'demo-schedule': ['projects'],
  'site-visits': ['projects'],
  quotation: ['projects'],
  billing: ['projects'],
  backoffice: ['projects'],
  'interior-design': ['projects', 'interior-catalogue'],
  'follow-ups': ['leads'],
  'ai-acquisition': ['client-master', 'leads'],
  'ai-sales-agent': ['leads'],
  'ai-knowledge': ['ai-sales-agent'],
  'meta-lead-integration': ['leads'],
  targets: ['quotation'],
  'product-manager': ['admin-product-managers'],
  'admin-product-managers': ['product-master'],
  'tms-tasks': ['tms-projects'],
  'tms-bom-requests': ['tms-projects'],
  'tms-procurement': ['tms-projects'],
  'tms-users': ['tms-projects'],
  'tms-completed-projects': ['tms-projects'],
  'my-sold-projects': ['projects', 'tms-projects'],
  'team-tasks': ['my-tasks'],
  'admin-task-assignment': ['my-tasks'],
  'hr-daily-reports': ['daily-report'],
  'daily-report-config': ['daily-report'],
  'partner-workspace': ['partners'],
  'partner-analytics': ['partners'],
  'quotation-requests': ['partners', 'quotation'],
  'partner-dashboard': ['partners'],
  'partner-profile': ['partners'],
  'partner-team': ['partners'],
  'partner-projects': ['partners', 'projects'],
  'partner-quotations': ['partner-projects', 'quotation-requests'],
  'partner-demos': ['partner-projects', 'demo-schedule'],
  'partner-support': ['partners', 'support-tickets'],
  'partner-materials': ['partners', 'materials'],
  'partner-marketing-requests': ['partners', 'marketing-requests']
};

/** Screens that open as a tab inside another one, as in the app's menu; they go on and off with it. */
export const TAB_OF: Record<string, string> = {
  'my-quotations': 'quotation',
  'product-catalog-overrides': 'product-master',
  'tms-dashboard': 'tms-projects',
  'tms-tab-access': 'tms-users',
  'team-daily-reports': 'daily-report'
};

/** What partners see after signing in; kept apart from the staff screens of the same name. */
const PARTNER_SIDE = new Set([
  'partner-dashboard', 'partner-profile', 'partner-team', 'partner-projects', 'partner-quotations', 'partner-demos',
  'partner-support', 'partner-materials', 'partner-marketing-requests'
]);
const PARTNER_SIDE_SECTION = 'Partner Portal';

/** Where a module with no screen of its own is listed. */
const SCREENLESS_SECTION: Record<string, string> = { festivalCampaigns: 'Marketing' };
const SCREENLESS_ICON: Record<string, string> = { festivalCampaigns: 'party-popper' };
const SCREENLESS_PREFIX = 'module:';

export interface ScreenItem {
  key: string;
  label: string;
  /** Icon name from the app's menu (lib/icons.tsx). */
  icon?: string;
  /** null = every organization has it; it can't be switched off. */
  moduleKey: string | null;
  /** Direct needs among the listed, switchable screens. */
  requires: string[];
  tabs: { key: string; label: string }[];
  /** Shown under the name when nothing more important is. */
  note?: string;
}
export interface ScreenSection {
  label: string;
  items: ScreenItem[];
}
export interface ScreenLayoutRow {
  key: string;
  label: string;
  section: string;
  order: number;
  icon?: string;
}
export type SectionModule = Pick<ModuleDefinition, 'key' | 'name' | 'navKeys' | 'dependsOn' | 'status' | 'availability' | 'ownerOrganizationId'>;

export const isRealScreen = (key: string): boolean => !key.startsWith(SCREENLESS_PREFIX);

/** Lays out every screen `orgId` could have (null = a new organization) in `layout`'s sections. */
export function buildScreenSections(layout: readonly ScreenLayoutRow[], modules: readonly SectionModule[], orgId: string | null): ScreenSection[] {
  const usable = modules.filter((m) => moduleIsLive(m) && (m.availability !== 'org_specific' || (orgId !== null && m.ownerOrganizationId === orgId)));
  const labels = new Map(layout.map((r) => [r.key, r.label]));
  const rows: (ScreenLayoutRow & { moduleKey: string | null })[] = [];
  for (const r of layout) {
    if (TAB_OF[r.key] || r.key.startsWith('custom:')) continue;
    // Owned by a module this organization can't have: not offered.
    const owner = moduleForNavKey(r.key, modules);
    if (owner && !usable.includes(owner)) continue;
    rows.push({ ...r, section: PARTNER_SIDE.has(r.key) ? PARTNER_SIDE_SECTION : r.section, moduleKey: CORE_NAV_KEYS.includes(r.key) ? null : owner?.key ?? null });
  }
  for (const m of usable) {
    if (rows.some((r) => r.moduleKey === m.key)) continue;
    rows.push({ key: SCREENLESS_PREFIX + m.key, label: m.name, section: SCREENLESS_SECTION[m.key] ?? 'Other', order: 1000, icon: SCREENLESS_ICON[m.key], moduleKey: m.key });
  }

  const switchable = new Set(rows.filter((r) => r.moduleKey).map((r) => r.key));
  const requiresOf = (r: (typeof rows)[number]): string[] => {
    const needs = new Set(SCREEN_REQUIRES[r.key] ?? []);
    // A module dependency set in the Module Master: need that module's first
    // screen, unless one of its screens is already needed.
    for (const dep of usable.find((m) => m.key === r.moduleKey)?.dependsOn ?? []) {
      const depRows = rows.filter((x) => x.moduleKey === dep);
      const depOrder = modules.find((m) => m.key === dep)?.navKeys ?? [];
      if (depRows.some((x) => needs.has(x.key))) continue;
      const first = depOrder.find((k) => depRows.some((x) => x.key === k)) ?? depRows[0]?.key;
      if (first) needs.add(first);
    }
    needs.delete(r.key);
    return [...needs].filter((k) => switchable.has(k));
  };

  const sections = new Map<string, ScreenItem[]>();
  for (const r of [...rows].sort((a, b) => a.section.localeCompare(b.section) || a.order - b.order || a.label.localeCompare(b.label))) {
    const tabs = Object.entries(TAB_OF).filter(([, host]) => host === r.key).map(([key]) => ({ key, label: labels.get(key) ?? key }));
    const list = sections.get(r.section) ?? [];
    list.push({ key: r.key, label: r.label, icon: r.icon, moduleKey: r.moduleKey, requires: r.moduleKey ? requiresOf(r) : [], tabs });
    sections.set(r.section, list);
  }
  return [...sections].map(([label, items]) => ({ label, items }));
}

export const allItems = (sections: readonly ScreenSection[]): ScreenItem[] => sections.flatMap((s) => s.items);

/** The switchable screens on for an organization. `states`: its module_config switches (missing = on). */
export function screensOn(sections: readonly ScreenSection[], entitled: ReadonlySet<string>, states: Readonly<Record<string, boolean>>): string[] {
  return allItems(sections).filter((i) => i.moduleKey && entitled.has(i.moduleKey) && states[i.key] !== false).map((i) => i.key);
}

/** `keys` plus everything they need, directly or through another screen. */
export function withRequired(items: readonly ScreenItem[], keys: Iterable<string>): Set<string> {
  const byKey = new Map(items.map((i) => [i.key, i]));
  const out = new Set<string>();
  const queue = [...keys];
  while (queue.length) {
    const key = queue.pop() as string;
    if (out.has(key)) continue;
    out.add(key);
    queue.push(...(byKey.get(key)?.requires ?? []));
  }
  return out;
}

/** `keys` plus every screen that needs one of them, directly or through another screen. */
export function withDependents(items: readonly ScreenItem[], keys: Iterable<string>): Set<string> {
  const out = new Set(keys);
  for (let grew = true; grew; ) {
    grew = false;
    for (const i of items) {
      if (!out.has(i.key) && i.requires.some((r) => out.has(r))) {
        out.add(i.key);
        grew = true;
      }
    }
  }
  return out;
}

/** Turns screens on (with what they need) or off (with what needs them). `also`: the extra ones that changed. */
export function switchScreens(items: readonly ScreenItem[], current: ReadonlySet<string>, keys: readonly string[], on: boolean): { next: Set<string>; also: string[] } {
  const known = new Set(items.filter((i) => i.moduleKey).map((i) => i.key));
  const asked = keys.filter((k) => known.has(k));
  const affected = on ? withRequired(items, asked) : withDependents(items, asked);
  const next = new Set(current);
  const also: string[] = [];
  for (const key of affected) {
    if (next.has(key) === on) continue;
    if (on) next.add(key);
    else next.delete(key);
    if (!asked.includes(key)) also.push(key);
  }
  return { next, also };
}

export interface ScreenChange {
  on: string[];
  off: string[];
  /** Modules that become available / unavailable as a result. */
  modulesOn: string[];
  modulesOff: string[];
}

/**
 * What going from `before` to `after` means. A module goes off only when its
 * last screen does, so one that already had no screen on is left alone.
 */
export function diffScreens(items: readonly ScreenItem[], before: ReadonlySet<string>, after: ReadonlySet<string>, entitled: ReadonlySet<string>): ScreenChange {
  const switchable = items.filter((i) => i.moduleKey);
  const modulesWith = (set: ReadonlySet<string>) => new Set(switchable.filter((i) => set.has(i.key)).map((i) => i.moduleKey as string));
  const had = modulesWith(before);
  const has = modulesWith(after);
  return {
    on: switchable.filter((i) => after.has(i.key) && !before.has(i.key)).map((i) => i.key),
    off: switchable.filter((i) => before.has(i.key) && !after.has(i.key)).map((i) => i.key),
    modulesOn: [...has].filter((k) => !entitled.has(k)),
    modulesOff: [...had].filter((k) => !has.has(k) && entitled.has(k))
  };
}
