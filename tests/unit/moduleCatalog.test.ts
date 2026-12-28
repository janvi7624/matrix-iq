import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  CORE_NAV_KEYS,
  CORE_ROUTE_PREFIXES,
  DEFAULT_MODULE_CATALOG,
  ModuleInputError,
  catalogAdditions,
  duplicateRoutePrefixes,
  moduleForNavKey,
  moduleForPath,
  parseModuleInput,
  pathUnder
} from '../../lib/moduleCatalog';
import { ALL_MODULES, PLANS } from '../../lib/plans';

// The Module Master's default catalogue must classify EVERYTHING: each Module
// Manager tile, page folder and API folder either belongs to a module or is
// deliberately core. Deny-by-default at build time — a new folder or tile
// fails here until someone decides which module it belongs to.

const ROOT = join(__dirname, '../..');
const catalog = DEFAULT_MODULE_CATALOG;

/** The keys of SEED_MODULES in lib/moduleConfigStore.ts, read from source (importing it would load the database). */
function seedTileKeys(): string[] {
  const src = readFileSync(join(ROOT, 'lib/moduleConfigStore.ts'), 'utf8');
  const start = src.indexOf('const SEED_MODULES');
  const end = src.indexOf('\n];', start);
  return [...src.slice(start, end).matchAll(/\bkey: '([^']+)'/g)].map((m) => m[1]);
}

const dirs = (rel: string) => readdirSync(join(ROOT, rel)).filter((n) => statSync(join(ROOT, rel, n)).isDirectory() && !n.startsWith('_') && !n.startsWith('('));

function classified(path: string): boolean {
  return moduleForPath(path, catalog) !== null || CORE_ROUTE_PREFIXES.includes(path);
}

// Sub-folders of mixed folders that are core (users, roles, settings…).
const CORE_SUBPATHS = [
  '/admin/users', '/admin/roles', '/admin/departments', '/admin/settings', '/admin/modules', '/admin/trash', '/admin/feedback', '/admin/customizations',
  '/hr/employees',
  '/api/admin/users', '/api/admin/roles', '/api/admin/departments', '/api/admin/settings', '/api/admin/modules', '/api/admin/trash', '/api/admin/feedback', '/api/admin/customizations',
  '/api/hr/employees', '/api/hr/roles'
];

describe('default module catalogue covers the app', () => {
  it('every Module Manager tile belongs to exactly one module or is core', () => {
    const keys = seedTileKeys();
    expect(keys.length).toBeGreaterThan(60);
    const unclassified = keys.filter((k) => !moduleForNavKey(k, catalog) && !CORE_NAV_KEYS.includes(k));
    expect(unclassified).toEqual([]);
    const claimed = catalog.flatMap((m) => m.navKeys);
    expect(claimed.length).toBe(new Set(claimed).size);
    expect(claimed.filter((k) => CORE_NAV_KEYS.includes(k))).toEqual([]);
  });

  it('every top-level page and API folder is a module route or core', () => {
    const pages = dirs('app').filter((d) => d !== 'api').map((d) => `/${d}`);
    const apis = dirs('app/api').map((d) => `/api/${d}`);
    expect([...pages, ...apis].filter((p) => !classified(p))).toEqual([]);
  });

  it('every sub-folder of the mixed folders (/admin, /hr and their APIs) is decided', () => {
    const mixed = ['admin', 'hr', 'api/admin', 'api/hr'];
    const subs = mixed.flatMap((m) => dirs(`app/${m}`).map((d) => `/${m}/${d}`));
    expect(subs.filter((p) => moduleForPath(p, catalog) === null && !CORE_SUBPATHS.includes(p))).toEqual([]);
  });

  it('no URL has two owners', () => {
    expect(duplicateRoutePrefixes(catalog)).toEqual([]);
  });

  it('every plan module and every marketing module is in the catalogue', () => {
    const keys = new Set(catalog.map((m) => m.key));
    expect(ALL_MODULES.map((m) => m.key).filter((k) => !keys.has(k))).toEqual([]);
    expect(PLANS.flatMap((p) => p.modules).filter((k) => !keys.has(k))).toEqual([]);
  });

  it('dependencies name real modules', () => {
    const keys = new Set(catalog.map((m) => m.key));
    expect(catalog.flatMap((m) => m.dependsOn).filter((d) => !keys.has(d))).toEqual([]);
  });
});

describe('moduleForPath', () => {
  const owner = (p: string) => moduleForPath(p, catalog)?.key ?? null;

  it('matches on segment boundaries, not string prefixes', () => {
    expect(owner('/po/123')).toBe('projects');
    expect(owner('/po-register')).toBe('accounts');
    expect(owner('/quotation')).toBe('quotations');
    expect(owner('/quotation-requests')).toBe('partnerPortal');
    expect(owner('/api/quotations/abc/pdf')).toBe('quotations');
  });

  it('the longest prefix wins inside mixed folders', () => {
    expect(owner('/api/admin/audit-log')).toBe('auditLog');
    expect(owner('/api/admin/users/1')).toBeNull();
    expect(owner('/hr/assets/new')).toBe('attendance');
    expect(owner('/hr/employees')).toBeNull();
    expect(owner('/hr/daily-reports')).toBe('dailyReports');
  });

  it('core paths belong to no module', () => {
    for (const p of ['/', '/login', '/api/auth/login', '/api/sidebar', '/api/modules', '/api/dashboard', '/profile']) expect(owner(p), p).toBeNull();
  });

  it('pathUnder ignores query strings and trailing slashes', () => {
    expect(pathUnder('/leads/?tab=x', '/leads')).toBe(true);
    expect(pathUnder('/leadsx', '/leads')).toBe(false);
  });
});

describe('moduleForNavKey', () => {
  it('maps Custom Module Builder tiles (custom:<key>) to the builder module', () => {
    expect(moduleForNavKey('custom:visitor-log', catalog)?.key).toBe('customModules');
    expect(moduleForNavKey('hr-assets', catalog)?.key).toBe('attendance');
    expect(moduleForNavKey('user-management', catalog)).toBeNull();
  });
});

describe('parseModuleInput', () => {
  const existing = new Set(['leads', 'projects']);
  const base = { key: 'assetTracking', name: 'Asset tracking', status: 'draft', tier: 'custom', availability: 'platform' };

  it('accepts a minimal module and splits list fields', () => {
    const m = parseModuleInput({ ...base, navKeys: 'a-tile\nb-tile', routePrefixes: '/assets, /api/assets', dependsOn: ['leads'] }, true, existing);
    expect(m).toMatchObject({ key: 'assetTracking', navKeys: ['a-tile', 'b-tile'], routePrefixes: ['/assets', '/api/assets'], dependsOn: ['leads'], version: '1.0.0' });
  });

  it('refuses bad keys, clashes, unknown dependencies and bad routes', () => {
    expect(() => parseModuleInput({ ...base, key: 'Bad Key' }, true, existing)).toThrow(ModuleInputError);
    expect(() => parseModuleInput({ ...base, key: 'leads' }, true, existing)).toThrow(/already exists/);
    expect(() => parseModuleInput({ ...base, dependsOn: ['nope'] }, true, existing)).toThrow(/Unknown dependency/);
    expect(() => parseModuleInput({ ...base, routePrefixes: 'assets' }, true, existing)).toThrow(/absolute path/);
    expect(() => parseModuleInput({ ...base, routePrefixes: '/api' }, true, existing)).toThrow(/absolute path/);
  });

  it('a one-organization module needs its owner; other availabilities drop it', () => {
    expect(() => parseModuleInput({ ...base, availability: 'org_specific' }, true, existing)).toThrow(/owner organization/);
    const owner = '11111111-1111-4111-8111-111111111111';
    expect(parseModuleInput({ ...base, availability: 'org_specific', ownerOrganizationId: owner }, true, existing).ownerOrganizationId).toBe(owner);
    expect(parseModuleInput({ ...base, availability: 'shared', ownerOrganizationId: owner }, true, existing).ownerOrganizationId).toBeNull();
  });
});

describe('catalogAdditions (Module Master rows catch up with new sidebar screens)', () => {
  const code = [
    { key: 'attendance', navKeys: ['hr-assets', 'hr-hiring'], routePrefixes: ['/hr/assets', '/hr/hiring', '/api/hr/hiring'] },
    { key: 'expenses', navKeys: ['travel-schedule'], routePrefixes: ['/travel-schedule'] },
    { key: 'brandNew', navKeys: ['x'], routePrefixes: ['/x'] }
  ];

  it('adds screens and routes a stored row is missing', () => {
    const stored = [
      { key: 'attendance', navKeys: ['hr-assets'], routePrefixes: ['/hr/assets'] },
      { key: 'expenses', navKeys: ['travel-schedule'], routePrefixes: ['/travel-schedule'] }
    ];
    expect(catalogAdditions(code, stored)).toEqual([{ key: 'attendance', navKeys: ['hr-hiring'], routePrefixes: ['/hr/hiring', '/api/hr/hiring'] }]);
  });

  it('leaves a key the Platform moved to another module, and rows not yet inserted, alone', () => {
    const stored = [
      { key: 'attendance', navKeys: ['hr-assets'], routePrefixes: ['/hr/assets'] },
      { key: 'expenses', navKeys: ['travel-schedule', 'hr-hiring'], routePrefixes: ['/travel-schedule', '/hr/hiring'] }
    ];
    expect(catalogAdditions(code, stored)).toEqual([{ key: 'attendance', navKeys: [], routePrefixes: ['/api/hr/hiring'] }]);
  });

  it('is a no-op once rows match the code', () => {
    expect(catalogAdditions(catalog, catalog)).toEqual([]);
  });
});
