import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MODULE_CATALOG, moduleForNavKey, moduleForPath } from '../../lib/moduleCatalog';
import { PLANS } from '../../lib/plans';
import { SCREEN_REQUIRES, TAB_OF, allItems, buildScreenSections, diffScreens, screensOn, switchScreens, withRequired } from '../../lib/platform/screenPlan';

// Layout read from SEED_MODULES' source (importing the store loads the database).
const src = readFileSync(join(__dirname, '../../lib/moduleConfigStore.ts'), 'utf8');
const seeds = src.slice(src.indexOf('const SEED_MODULES'), src.indexOf('\n];', src.indexOf('const SEED_MODULES')));
const layout = seeds.split('\n').flatMap((line) => {
  const key = /\bkey: '([^']+)'/.exec(line)?.[1];
  if (!key) return [];
  return [{ key, label: /\blabel: '([^']+)'/.exec(line)?.[1] ?? key, section: /\bsection: '([^']+)'/.exec(line)?.[1] ?? 'Partner Portal', order: Number(/\border: (\d+)/.exec(line)?.[1] ?? 0) }];
});
const sections = buildScreenSections(layout, DEFAULT_MODULE_CATALOG, null);
const items = allItems(sections);
const section = (label: string) => sections.find((s) => s.label === label)?.items.map((i) => i.key) ?? [];
const modulesOf = (keys: Iterable<string>) => new Set([...keys].map((k) => items.find((i) => i.key === k)?.moduleKey));

describe('sections', () => {
  it('HR holds employees, reimbursement, admin expenses and travel together', () => {
    expect(section('HR')).toEqual(expect.arrayContaining(['hr-employees', 'reimbursement', 'admin-expenses', 'travel-schedule', 'hr-assets']));
  });
  it('lists every screen once; core ones cannot be switched', () => {
    const keys = items.map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
    const listed = new Set([...keys, ...items.flatMap((i) => i.tabs.map((t) => t.key))]);
    expect(layout.map((r) => r.key).filter((k) => !listed.has(k))).toEqual([]);
    expect(items.find((i) => i.key === 'hr-employees')?.moduleKey).toBeNull();
  });
  it('a module without a screen is still offered', () => {
    expect(section('Marketing')).toContain('module:festivalCampaigns');
  });
  it('another organization’s own module is not offered', () => {
    const own = { ...DEFAULT_MODULE_CATALOG[0], key: 'special', name: 'Special', navKeys: ['special'], dependsOn: [], availability: 'org_specific' as const, ownerOrganizationId: 'org-a' };
    const row = { key: 'special', label: 'Special', section: 'Sales', order: 1 };
    const has = (org: string | null) => allItems(buildScreenSections([...layout, row], [...DEFAULT_MODULE_CATALOG, own], org)).some((i) => i.key === 'special');
    expect([has('org-a'), has('org-b'), has(null)]).toEqual([true, false, false]);
  });
  it('requirements and tabs name real screens', () => {
    const keys = new Set(layout.map((r) => r.key).concat('partner-workspace'));
    const used = [...Object.entries(SCREEN_REQUIRES), ...Object.entries(TAB_OF).map(([k, v]) => [k, [v]] as const)].flatMap(([k, v]) => [k, ...v]);
    expect(used.filter((k) => !keys.has(k))).toEqual([]);
  });
});

describe('switching', () => {
  it('Demo Schedule brings Projects', () => {
    const { next, also } = switchScreens(items, new Set(), ['demo-schedule'], true);
    expect([...next].sort()).toEqual(['demo-schedule', 'projects']);
    expect(also).toEqual(['projects']);
  });
  it('turning Projects off takes what needs it, directly or not', () => {
    const all = new Set(items.filter((i) => i.moduleKey).map((i) => i.key));
    const { next } = switchScreens(items, all, ['projects'], false);
    for (const k of ['demo-schedule', 'quotation', 'targets', 'partner-demos']) expect(next.has(k)).toBe(false);
    for (const k of ['leads', 'reimbursement', 'tms-tasks']) expect(next.has(k)).toBe(true);
  });
  it('a Module Master dependency is followed too', () => {
    const catalog = DEFAULT_MODULE_CATALOG.map((m) => (m.key === 'support' ? { ...m, dependsOn: ['tms'] } : m));
    expect([...withRequired(allItems(buildScreenSections(layout, catalog, null)), ['support-tickets'])]).toContain('tms-projects');
  });
  it('core screens are never switched', () => {
    expect(switchScreens(items, new Set(), ['hr-employees'], true).next.size).toBe(0);
  });
  it('no plan is made to include a module it does not sell', () => {
    for (const plan of PLANS) {
      const entitled = new Set<string>(plan.modules);
      const on = screensOn(sections, entitled, {});
      expect([...modulesOf(withRequired(items, on))].filter((m) => !entitled.has(m as string)), plan.id).toEqual([]);
    }
  });
});

describe('diffScreens', () => {
  const S = (...k: string[]) => new Set(k);
  it('a module goes off only with its last screen', () => {
    expect(diffScreens(items, S('reimbursement', 'admin-expenses'), S('reimbursement'), S('expenses')).modulesOff).toEqual([]);
    expect(diffScreens(items, S('reimbursement'), S(), S('expenses')).modulesOff).toEqual(['expenses']);
  });
  it('a module that had no screen on is left alone', () => {
    expect(diffScreens(items, S('leads'), S('leads', 'projects'), S('leads', 'expenses'))).toEqual({ on: ['projects'], off: [], modulesOn: ['projects'], modulesOff: [] });
  });
});

describe('module ownership', () => {
  it('the technical person picker works without TMS', () => {
    const stored = DEFAULT_MODULE_CATALOG.map((m) => (m.key === 'tms' ? { ...m, routePrefixes: [...m.routePrefixes, '/api/technical-roster'] } : m));
    expect(moduleForPath('/api/technical-roster', stored)).toBeNull();
    expect(moduleForPath('/api/tms/projects', stored)?.key).toBe('tms');
  });
  it('a tile added after seeding still belongs to its module', () => {
    const stored = DEFAULT_MODULE_CATALOG.map((m) => ({ ...m, navKeys: m.navKeys.filter((k) => k !== 'tms-completed-projects') }));
    expect(moduleForNavKey('tms-completed-projects', stored)?.key).toBe('tms');
  });
});
