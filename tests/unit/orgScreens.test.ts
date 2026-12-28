import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MODULE_CATALOG } from '../../lib/moduleCatalog';
import { computeEntitlements, type EntitlementOverride } from '../../lib/entitlementRules';

// applyScreenChange against an in-memory organization: which grants,
// restrictions and screen switches a change writes.

const h = vi.hoisted(() => ({ plan: [] as string[], overrides: [] as EntitlementOverride[], states: {} as Record<string, boolean>, n: 0 }));
const LAYOUT = [
  { key: 'projects', label: 'Projects', section: 'Sales', order: 1 },
  { key: 'billing', label: 'Billing', section: 'Sales', order: 2 },
  { key: 'backoffice', label: 'Back Office', section: 'Operations', order: 1 },
  { key: 'demo-schedule', label: 'Demo Schedule', section: 'Sales', order: 3 },
  { key: 'site-visits', label: 'Site Visits', section: 'Sales', order: 4 },
  { key: 'reimbursement', label: 'Reimbursement', section: 'HR', order: 1 },
  { key: 'travel-schedule', label: 'Travel', section: 'HR', order: 2 }
];
const resolve = () => computeEntitlements({ orgId: 'o', catalog: DEFAULT_MODULE_CATALOG, planModules: h.plan, addOnModules: [], overrides: h.overrides, now: new Date() });

vi.mock('../../lib/moduleConfigStore', () => ({
  listOrgModuleLayout: async () => LAYOUT,
  getOrgScreenStates: async () => ({ ...h.states }),
  setOrgScreens: async (_: string, keys: string[], on: string[]) => { for (const k of keys) h.states[k] = on.includes(k); }
}));
vi.mock('../../lib/platform/entitlementStore', () => ({
  invalidateEntitlements: () => {},
  listModules: async () => DEFAULT_MODULE_CATALOG.map((m) => (m.key === 'fieldOps' ? { ...m, priceMonthly: 500 } : m)),
  listOrgOverrides: async () => [...h.overrides],
  resolveOrgEntitlements: async () => resolve(),
  addOrgOverride: async (_: string, i: { moduleKey: string; source: EntitlementOverride['source']; priceMonthly: number | null; reason: string }) => {
    h.overrides.push({ id: `x${++h.n}`, moduleKey: i.moduleKey, source: i.source, effect: i.source === 'restriction' ? 'deny' : 'grant', startsAt: new Date(0).toISOString(), expiresAt: null, priceMonthly: i.priceMonthly, reason: i.reason, createdBy: 't', createdAt: '', revokedAt: null, revokedBy: null });
    return 'x';
  },
  revokeOrgOverride: async (_: string, id: string) => { h.overrides = h.overrides.map((o) => (o.id === id ? { ...o, revokedAt: new Date().toISOString() } : o)); return null; }
}));

import { applyNewOrgScreens, applyScreenChange, loadOrgScreens, parseScreenChange } from '../../lib/platform/orgScreens';

const run = (on: string[], off: string[], prices: Record<string, number> = {}) => applyScreenChange('o', { on, off, reason: 'r', prices }, 't');
const onNow = async () => (await loadOrgScreens('o')).on.sort();
const live = () => h.overrides.filter((o) => !o.revokedAt).map((o) => [o.moduleKey, o.source, o.priceMonthly]);

beforeEach(() => { h.plan = []; h.overrides = []; h.states = {}; });

describe('applyScreenChange', () => {
  it('Demo Schedule alone gives demos and projects, and nothing else of those packages', async () => {
    await run(['demo-schedule'], []);
    expect(await onNow()).toEqual(['demo-schedule', 'projects']);
    expect(live()).toEqual(expect.arrayContaining([['fieldOps', 'assigned', 500], ['projects', 'assigned', null]]));
    expect(h.states).toMatchObject({ 'site-visits': false, billing: false });
  });
  it('an agreed price wins over the list price, including free', async () => {
    await run(['demo-schedule'], [], { fieldOps: 0, projects: 900 });
    expect(live()).toEqual(expect.arrayContaining([['fieldOps', 'assigned', null], ['projects', 'assigned', 900]]));
  });
  it('one screen off keeps the package; the last one restricts a plan package', async () => {
    h.plan = ['expenses'];
    await run([], ['travel-schedule']);
    expect(live()).toEqual([]);
    expect(await onNow()).toEqual(['reimbursement']);
    await run([], ['reimbursement']);
    expect(live()).toEqual([['expenses', 'restriction', null]]);
  });
  it('turning a restricted plan package back on lifts the restriction, with only what was picked', async () => {
    h.plan = ['expenses'];
    await run([], ['reimbursement', 'travel-schedule']);
    await run(['reimbursement'], []);
    expect(live()).toEqual([]);
    expect(await onNow()).toEqual(['reimbursement']);
  });
  it('a granted package is revoked, and dependents go with it even if the caller left them out', async () => {
    await run(['demo-schedule'], []);
    await run([], ['projects']);
    expect(live()).toEqual([]);
    expect(await onNow()).toEqual([]);
  });
  it('refuses unknown and contradictory requests', async () => {
    await expect(run(['nope'], [])).rejects.toThrow(/cannot be switched/);
    await expect(run(['demo-schedule'], ['projects'])).rejects.toThrow(/Still needed/);
    expect(() => parseScreenChange({ on: ['a'], off: ['a'], reason: 'r' })).toThrow();
    expect(() => parseScreenChange({ on: ['a'] })).toThrow(/reason/);
    expect(h.overrides).toEqual([]);
  });
  it('a new organization gets exactly what was picked out of its plan', async () => {
    h.plan = ['projects', 'expenses'];
    await applyNewOrgScreens('o', ['reimbursement', 'demo-schedule'], 't');
    expect(await onNow()).toEqual(['demo-schedule', 'projects', 'reimbursement']);
    expect(live()).toEqual([['fieldOps', 'assigned', 500]]);
  });
});
