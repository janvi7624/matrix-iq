import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MODULE_CATALOG, moduleForNavKey } from '../../lib/moduleCatalog';
import { computeEntitlements } from '../../lib/entitlementRules';

// Module Manager, Role Management and Department → Features list only the
// modules the organization has, and saving there leaves the others alone.

type Row = Record<string, unknown>;
const ORG = '00000000-0000-4000-8000-0000000000aa';
const PLAN = ['leads', 'quotations', 'projects'];
const st = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));
vi.mock('../../lib/db', () => ({
  isUuid: () => true,
  sequelize: {},
  db: {
    ModuleConfig: {
      count: async () => st.rows.length,
      destroy: async () => 0,
      bulkCreate: async (rows: Row[]) => void st.rows.push(...rows.map((r) => ({ ...r }))),
      findAll: async () =>
        st.rows.map((r) => ({
          get: (k?: unknown) => (typeof k === 'string' ? r[k] : { ...r }),
          update: async (attrs: Row) => Object.assign(r, attrs)
        }))
    }
  }
}));
vi.mock('../../lib/tenant/configOrg', () => ({ configOrgId: async () => ORG, missingOrgFallback: () => ORG }));
vi.mock('../../lib/platform/entitlementStore', () => ({
  listModules: async () => DEFAULT_MODULE_CATALOG,
  resolveOrgEntitlements: async (orgId: string) =>
    computeEntitlements({ orgId, catalog: DEFAULT_MODULE_CATALOG, planModules: PLAN, addOnModules: [], overrides: [], now: new Date() })
}));

import { listEntitledModuleConfigs, listModuleConfigs, setDepartmentModules } from '../../lib/moduleConfigStore';
import { setAllModulePermissions } from '../../lib/rolePermissionEdits';

const row = (key: string) => st.rows.find((r) => r.key === key)!;

beforeEach(async () => {
  vi.stubEnv('MODULE_ENTITLEMENTS', 'enforce');
  if (!st.rows.length) await listModuleConfigs(); // first run adds every built-in tile
});

describe('listEntitledModuleConfigs', () => {
  it('lists the modules in the plan and the core screens, nothing else', async () => {
    const all = (await listModuleConfigs()).map((m) => m.key);
    const listed = (await listEntitledModuleConfigs()).map((m) => m.key);
    expect(listed).toEqual(all.filter((k) => { const owner = moduleForNavKey(k, DEFAULT_MODULE_CATALOG); return !owner || PLAN.includes(owner.key); }));
    expect(listed).toEqual(expect.arrayContaining(['projects', 'module-manager']));
    expect(listed.length).toBeLessThan(all.length);
  });

  it('keeps a turned-off screen of a module in the plan', async () => {
    (await listModuleConfigs()).find((m) => m.key === 'projects')!.enabled = false;
    expect((await listEntitledModuleConfigs()).find((m) => m.key === 'projects')).toMatchObject({ enabled: false });
  });
});

describe('setDepartmentModules', () => {
  it('changes only the modules it is given', async () => {
    for (const r of st.rows) r.visibleToDepartments = [];
    row('projects').visibleToDepartments = ['Sales'];
    const unlisted = (await listModuleConfigs()).map((m) => m.key).filter((k) => !['projects', 'module-manager'].includes(k));
    const result = await setDepartmentModules('Tech', { show: ['projects'], hide: ['module-manager'] }, ['Tech', 'Sales', 'HR']);
    expect(result).toEqual({ updated: 2, onlyThisDepartment: [] });
    expect(row('projects').visibleToDepartments).toEqual(['Sales', 'Tech']);
    expect(row('module-manager').visibleToDepartments).toEqual(['Sales', 'HR']);
    for (const key of unlisted) expect(row(key).visibleToDepartments, key).toEqual([]);
  });
});

describe('setAllModulePermissions', () => {
  const stored = { projects: { view: false }, tms: { view: true, edit: false } };

  it('select all grants the listed modules and leaves the others as stored', () => {
    expect(setAllModulePermissions(stored, ['projects', 'leads'], ['view', 'edit'], true)).toEqual({
      projects: { view: true, edit: true },
      leads: { view: true, edit: true },
      tms: { view: true, edit: false }
    });
  });

  it('clear all leaves nothing granted, listed or not', () => {
    expect(setAllModulePermissions(stored, ['projects'], ['view', 'edit'], false)).toEqual({
      projects: { view: false, edit: false },
      tms: { view: false, edit: false }
    });
  });
});
