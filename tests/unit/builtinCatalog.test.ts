import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const flag = vi.hoisted(() => ({ on: false, asked: [] as string[] }));
vi.mock('@/lib/platform/featureFlags', () => ({
  isFeatureEnabled: async (key: string, orgId: string) => { flag.asked.push(`${key}:${orgId}`); return flag.on; }
}));

import { BUILTIN_CATALOG, STARTER_CATALOG_FLAG, catalogForOrg } from '@/lib/builtinCatalog';
import { CATALOGS } from '@/lib/catalogRegistry';
import { EMPTY_CATALOG, quotableProducts } from '@/lib/catalogBase';
import { buildOverrideMap, type CatalogOverrideRow } from '@/lib/catalogOverrides';
import { buildDemoCatalog } from '@/lib/domainProducts';
import { buildPoProductOptions, masterProductOptions } from '@/lib/poRegisterProducts';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';

const OTHER_ORG = '84a00ebd-0000-4000-8000-000000000000';
const FULL = { starter: true, records: BUILTIN_CATALOG };
const own: CatalogOverrideRow = { catalog: 'standee', productKey: 'MY-1', name: 'My standee', fields: { category: 'Totem', details: 'My standee', partnerPrice: 10, endUserPrice: 20 } };

beforeEach(() => { flag.on = false; flag.asked = []; });

describe('who gets the built-in product list', () => {
  it('NANTA always, without asking the flag', async () => {
    const c = await catalogForOrg(NANTA_ORG_ID);
    expect(c.starter).toBe(true);
    expect(Object.keys(c.records.robotics).length).toBeGreaterThan(5);
    expect(flag.asked).toEqual([]);
  });
  it('another organization starts empty', async () => {
    expect(await catalogForOrg(OTHER_ORG)).toEqual({ starter: false, records: {} });
    expect(flag.asked).toEqual([`${STARTER_CATALOG_FLAG}:${OTHER_ORG}`]);
  });
  it('another organization with the flag on gets it', async () => {
    flag.on = true;
    expect(await catalogForOrg(OTHER_ORG)).toEqual(FULL);
  });
  it('has records for every catalog in the registry', () => {
    for (const c of CATALOGS) expect(Object.keys(BUILTIN_CATALOG[c.id] ?? {}).length, c.id).toBeGreaterThan(0);
  });
});

describe('screens of an organization without the list', () => {
  it('offers no calculator, except for products it added itself', () => {
    expect(Object.values(quotableProducts(EMPTY_CATALOG, new Map())).some(Boolean)).toBe(false);
    const sells = quotableProducts(EMPTY_CATALOG, buildOverrideMap([own]));
    expect(sells).toMatchObject({ standee: true, av: true, led: false, robotics: false, ai: false, avSolution: false });
  });
  it('hides a product type once its only product is discontinued', () => {
    const rows = [{ ...own, fields: { ...own.fields, discontinued: true } }];
    expect(quotableProducts(EMPTY_CATALOG, buildOverrideMap(rows)).av).toBe(false);
  });
  it('demo form: only System Integration, plus its own products as suggestions', () => {
    expect(buildDemoCatalog(EMPTY_CATALOG, [], ['Wardrobe', ' Sofa ', 'Sofa'])).toEqual({
      domains: ['si'], groups: {}, flat: { av: [], ai: [], robotics: [], visitiq: [] }, ownProducts: ['Sofa', 'Wardrobe']
    });
    expect(buildDemoCatalog(EMPTY_CATALOG, [own], []).groups).toEqual({ av: [{ product: 'Standee', models: ['MY-1'] }] });
  });
  it('PO Register: its own additions and its Product Master', () => {
    expect(buildPoProductOptions({}, [])).toEqual([]);
    expect(buildPoProductOptions({}, [own])).toEqual([{ department: 'AV', group: 'AV — Standee', name: 'My standee', model: 'MY-1', price: 20 }]);
    expect(masterProductOptions([{ name: 'Sofa', category: 'Living Room', sellingPrice: 500 }, { name: 'Sofa' }, { name: 'Lamp', sellingPrice: 0 }])).toEqual([
      { department: 'Products', group: 'Products — Living Room', name: 'Sofa', model: 'Sofa', price: 500 },
      { department: 'Products', group: 'Products — General', name: 'Lamp', model: 'Lamp', price: null }
    ]);
  });
});

describe('screens of an organization with the list', () => {
  it('offers everything', () => {
    expect(Object.values(quotableProducts(FULL, new Map())).every(Boolean)).toBe(true);
    const demo = buildDemoCatalog(FULL, [], []);
    expect(demo.domains).toEqual(['av', 'robotics', 'ai', 'si', 'visitiq']);
    expect(demo.groups.av).toHaveLength(6);
  });
  it('sends no price to the demo form', () => {
    expect(JSON.stringify(buildDemoCatalog(FULL, [own], []))).not.toMatch(/price/i);
  });
});

// The whole point: dealer prices must never be compiled into browser code.
describe('the built-in records stay on the server', () => {
  const root = path.resolve(__dirname, '../..');
  const resolve = (from: string, spec: string): string | null => {
    const base = spec.startsWith('@/') ? path.join(root, spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(from), spec) : null;
    if (!base) return null;
    for (const f of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) if (/\.tsx?$/.test(f) && fs.existsSync(f)) return f;
    return null;
  };
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));

  it('no client file reaches lib/data/builtin', () => {
    const queue = ['app', 'components', 'lib'].flatMap((d) => files(path.join(root, d))).filter((f) => /^\s*['"]use client['"]/.test(fs.readFileSync(f, 'utf8')));
    expect(queue.length).toBeGreaterThan(100);
    const seen = new Set(queue);
    const bad: string[] = [];
    while (queue.length) {
      const file = queue.pop()!;
      const source = fs.readFileSync(file, 'utf8');
      if (/^\s*['"]use server['"]/.test(source)) continue;
      for (const m of source.matchAll(/(?:^|\n)\s*(import|export)\s+(type\s+)?[^;'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        if (m[2]) continue;
        const target = resolve(file, m[3] ?? m[4]);
        if (!target || seen.has(target)) continue;
        if (target.includes(path.join('lib', 'data', 'builtin'))) bad.push(`${path.relative(root, file)} -> ${path.relative(root, target)}`);
        seen.add(target);
        queue.push(target);
      }
    }
    expect(bad).toEqual([]);
  }, 30_000); // reads every client file; slow on a busy machine
});
