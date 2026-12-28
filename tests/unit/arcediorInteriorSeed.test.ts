import { describe, expect, it } from 'vitest';
import seed from '../../db/seeders/20261228110000-arcedior-interior-modules.js';
import fs from 'fs';
import { validateItemInput } from '../../lib/imd/catalogStore';
import { priceDesign, type PricingCatalogItem } from '../../lib/imd/pricing';

const { ITEMS, FAMILIES, CATEGORIES, DESIGNS, optionGroups } = seed as unknown as {
  ITEMS: [string, string, string, string, number, number, number, number, string, string][];
  FAMILIES: [string, string][];
  CATEGORIES: [string, string, number][];
  DESIGNS: [string, string, string, [string, string, number, number, number, [string, number][]][]][];
  optionGroups: (level: string, rate: number) => PricingCatalogItem['option_groups'];
};
const firstSeeder = fs.readFileSync('db/seeders/20261226100000-arcedior-demo-data.js', 'utf8');

describe('Arcedior interior demo modules', () => {
  it('every module is one the catalogue form would accept, unchanged', () => {
    for (const [code, , name, item_type, rate, width_mm, height_mm, depth_mm, level] of ITEMS) {
      const groups = optionGroups(level, rate);
      const v = validateItemInput({ code, name, item_type, rate, gst_percent: 18, width_mm, height_mm, depth_mm, pricing_method: 'fixed', unit: 'nos', option_groups: groups });
      expect(v).toMatchObject({ code, name, item_type, rate, width_mm, height_mm, depth_mm });
      expect(JSON.parse(v.option_groups as string)).toEqual(groups);
    }
  });
  it('codes and CAD block names are unique, and clash with none of the first seeder\'s', () => {
    expect(new Set(ITEMS.map(([code]) => code)).size).toBe(ITEMS.length);
    expect(new Set(ITEMS.map((i) => i[9])).size).toBe(ITEMS.length);
    for (const [code] of ITEMS) expect(firstSeeder).not.toContain(`'${code}'`);
  });
  it('families, categories, projects and design items all exist', () => {
    const families = FAMILIES.map(([, name]) => name);
    expect(new Set(families).size).toBe(families.length);
    for (const [category] of FAMILIES) expect(CATEGORIES.map(([n]) => n)).toContain(category);
    for (const [, family] of ITEMS) expect(families).toContain(family);
    const codes = new Set(ITEMS.map(([code]) => code));
    for (const [, project, , rooms] of DESIGNS) {
      expect(firstSeeder).toContain(`'${project}'`);
      for (const [, , , , , items] of rooms) for (const [code] of items) expect(codes.has(code) || firstSeeder.includes(`'${code}'`)).toBe(true);
    }
  });
  it('Good, Better and Best give three rising prices', () => {
    for (const [code, , name, , rate, width_mm, height_mm, depth_mm, level] of ITEMS) {
      const item: PricingCatalogItem = { id: code, name, pricing_method: 'fixed', unit: 'nos', rate, gst_percent: 18, option_groups: optionGroups(level, rate) };
      const total = (choice: string) => priceDesign([{ id: '1', room: 'R', name, catalogItem: item, width_mm, height_mm, depth_mm, qty: 1, materials: {}, options: { finish_level: choice } }] as never, [], {} as never).totals.taxable;
      expect(total('good')).toBe(rate);
      expect(total('better')).toBeGreaterThan(total('good'));
      expect(total('best')).toBeGreaterThan(total('better'));
    }
  });
});
