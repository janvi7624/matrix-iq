import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/db', () => ({ db: {}, sequelize: {} }));
vi.mock('../../lib/tenant/scoping', () => ({ sqlOrgId: async () => 'org' }));

const { validateItemInput, validateMaterialInput, overridesFrom, ImdError } = await import('../../lib/imd/catalogStore');
const { normalizeWorkspace } = await import('../../lib/imd/designStore');
const { hardwareFromText, hardwareToText } = await import('../../lib/imd/excel');

describe('imd catalogue validation', () => {
  it('requires code and name, clamps construction, serialises JSON columns', () => {
    expect(() => validateItemInput({ name: 'X' })).toThrow(ImdError);
    const v = validateItemInput({ code: 'B1', name: 'Base', pricing_method: 'panel', construction: { shutters: 99, shelves: -2, back: 1 }, hardware: [{ name: 'Hinge', qty: 2, rate: 50 }, { name: '', qty: 1, rate: 1 }] });
    expect(JSON.parse(v.construction)).toEqual({ back: true, shelves: 0, shutters: 10, drawers: 0 });
    expect(JSON.parse(v.hardware)).toEqual([{ name: 'Hinge', qty: 2, rate: 50 }]);
    expect(v.gst_percent).toBe(18);
  });

  it('rejects bad GST, negative rates and min > max', () => {
    expect(() => validateItemInput({ code: 'a', name: 'a', gst_percent: 150 })).toThrow(/GST/);
    expect(() => validateItemInput({ code: 'a', name: 'a', rate: -1 })).toThrow(/Rate/);
    expect(() => validateItemInput({ code: 'a', name: 'a', min_width_mm: 900, max_width_mm: 600 })).toThrow(/minimum/);
  });

  it('defaults edge band to per rmt and requires a kind', () => {
    expect(validateMaterialInput({ code: 'E', name: 'Edge', kind: 'edge_band' }).rate_unit).toBe('rmt');
    expect(() => validateMaterialInput({ code: 'E', name: 'Edge' })).toThrow(/kind/);
  });

  it('price list overrides fall back to the default list', () => {
    const lists = [{ id: 'a', name: 'A', region: '', is_default: true, status: 'active' as const, rates: [{ target_kind: 'item' as const, target_id: 'i1', rate: 5 }] }];
    expect(overridesFrom(lists, null).items).toEqual({ i1: 5 });
  });
});

describe('imd workspace normalisation', () => {
  it('drops unknown material roles and non-uuid ids, clamps percentages', () => {
    const w = normalizeWorkspace({
      settings: { discountPercent: 250, wastagePercent: -5 },
      rooms: [{ name: 'Kitchen', items: [{ name: 'Cab', qty: 0, catalog_item_id: 'nope', materials: { carcass: '11111111-1111-4111-8111-111111111111', evil: 'x' }, gst_percent: 500 }] }]
    });
    expect(w.settings.discountPercent).toBe(100);
    expect(w.settings.wastagePercent).toBe(0);
    const it0 = w.rooms[0].items[0];
    expect(it0.qty).toBe(1);
    expect(it0.catalog_item_id).toBeNull();
    expect(it0.materials).toEqual({ carcass: '11111111-1111-4111-8111-111111111111' });
    expect(it0.gst_percent).toBeNull();
  });

  it('requires room names', () => {
    expect(() => normalizeWorkspace({ rooms: [{ name: ' ' }] })).toThrow(/name/);
  });
});

describe('imd excel hardware cell', () => {
  it('round-trips', () => {
    const h = [{ name: 'Hinge', qty: 4, rate: 50 }, { name: 'Handle', qty: 2, rate: 120.5 }];
    expect(hardwareFromText(hardwareToText(h))).toEqual(h);
  });
});

describe('imd furniture library validation', async () => {
  const { normalizeOptionGroups, safeUrl, normalizeImages } = await import('../../lib/imd/catalogStore');
  it('normalises option groups: slug keys, dedupe, per, finite deltas', () => {
    const g = normalizeOptionGroups([
      { label: 'Handle Type', required: 1, choices: [{ label: 'Profile' }, { label: 'Knob', price_delta: '150', per: 'bogus' }, { label: 'Knob' }] },
      { label: 'Handle Type', choices: [{ label: 'x' }] },
      { label: '', choices: [{ label: 'y' }] }
    ]);
    expect(g).toEqual([{ key: 'handle_type', label: 'Handle Type', required: true, choices: [{ key: 'profile', label: 'Profile', price_delta: 0, per: 'unit' }, { key: 'knob', label: 'Knob', price_delta: 150, per: 'unit' }] }]);
  });
  it('rejects groups without choices and bad deltas', () => {
    expect(() => normalizeOptionGroups([{ label: 'Lights', choices: [] }])).toThrow(/at least one choice/);
    expect(() => normalizeOptionGroups([{ label: 'L', choices: [{ label: 'a', price_delta: 'abc' }] }])).toThrow(/valid price/);
  });
  it('only keeps http(s) and site-relative URLs', () => {
    expect(safeUrl('javascript:alert(1)')).toBe('');
    expect(safeUrl('//evil.com/x')).toBe('');
    expect(safeUrl('https://cdn.example.com/a.glb')).toBe('https://cdn.example.com/a.glb');
    expect(safeUrl('/uploads/a.dxf')).toBe('/uploads/a.dxf');
    expect(normalizeImages([{ url: 'data:image/png;base64,xx' }, { url: 'https://x/y.jpg', caption: 'Front' }])).toEqual([{ url: 'https://x/y.jpg', caption: 'Front' }]);
  });
});

describe('imd unique violation detection', async () => {
  const { isUniqueViolation } = await import('../../lib/imd/catalogStore');
  it('recognises Sequelize and raw pg unique errors', () => {
    expect(isUniqueViolation({ name: 'SequelizeUniqueConstraintError', message: 'Validation error' })).toBe(true);
    expect(isUniqueViolation({ name: 'SequelizeDatabaseError', message: 'x', parent: { code: '23505' } })).toBe(true);
    expect(isUniqueViolation({ name: 'Error', message: 'boom' })).toBe(false);
  });
});
