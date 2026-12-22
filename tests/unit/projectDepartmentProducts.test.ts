import { describe, expect, it } from 'vitest';
import {
  departmentForCategory,
  departmentProductsError,
  formatDepartmentProducts,
  parseDepartmentProducts,
  productsByDepartment,
  prunePicks
} from '@/lib/projectDepartmentProducts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

describe('departmentForCategory', () => {
  it('maps the real Product Manager categories', () => {
    expect(departmentForCategory('AI Analytics')).toBe('ai');
    expect(departmentForCategory('Software')).toBe('ai');
    expect(departmentForCategory('VisitIQ')).toBe('ai');
    expect(departmentForCategory('AV')).toBe('av');
    expect(departmentForCategory('Delivery Robot')).toBe('robotics');
    expect(departmentForCategory('Quadruped Robot')).toBe('robotics');
    expect(departmentForCategory('Robotic Lawn Mower')).toBe('robotics');
    expect(departmentForCategory('Outdoor Sweeper Robot')).toBe('robotics');
  });
  it('sends unknown or empty categories to Other, never drops them', () => {
    expect(departmentForCategory('Furniture')).toBe('other');
    expect(departmentForCategory('')).toBe('other');
    expect(departmentForCategory(null)).toBe('other');
  });
});

describe('productsByDepartment', () => {
  it('groups by department then category, names in natural order', () => {
    const g = productsByDepartment([
      { id: '1', name: 'T10', category: 'Delivery Robot' },
      { id: '2', name: 'T9', category: 'Delivery Robot' },
      { id: '3', name: 'LED Display', category: 'AV' },
      { id: '4', name: 'Chair', category: 'Furniture' }
    ]);
    expect(g.robotics[0].products.map((p) => p.name)).toEqual(['T9', 'T10']);
    expect(g.av[0].category).toBe('AV');
    expect(g.other[0].products[0].name).toBe('Chair');
    expect(g.ai).toEqual([]);
  });
});

describe('parseDepartmentProducts', () => {
  it('keeps picks only for the project’s departments and drops bad ids / duplicates', () => {
    const r = parseDepartmentProducts(
      {
        ai: { products: [{ id: A, name: 'NTRA Retail' }, { id: A, name: 'dup' }, { id: 'nope', name: 'x' }], other: false },
        av: { products: [{ id: B, name: 'LED Display' }] }
      },
      ['ai']
    );
    expect(r).toEqual({ ok: true, value: { ai: { products: [{ id: A, name: 'NTRA Retail' }], other: false, otherText: '' } } });
  });
  it('rejects Other ticked without text', () => {
    const r = parseDepartmentProducts({ robotics: { products: [], other: true, otherText: '  ' } }, ['robotics']);
    expect(r.ok).toBe(false);
  });
  it('keeps Other with text and trims it', () => {
    const r = parseDepartmentProducts({ other: { products: [], other: true, otherText: '  Smart podium ' } }, ['other']);
    expect(r).toEqual({ ok: true, value: { other: { products: [], other: true, otherText: 'Smart podium' } } });
  });
  it('treats junk as nothing picked', () => {
    expect(parseDepartmentProducts(null, ['ai'])).toEqual({ ok: true, value: {} });
    expect(parseDepartmentProducts([1, 2], ['ai'])).toEqual({ ok: true, value: {} });
  });
});

describe('client helpers', () => {
  it('flags Other without text, prunes unticked departments, formats one line', () => {
    const picks = { ai: { products: [{ id: A, name: 'MatrixIQ' }], other: true, otherText: 'Custom bot' }, av: { products: [], other: true, otherText: '' } };
    expect(departmentProductsError(picks, ['ai'])).toBeNull();
    expect(departmentProductsError(picks, ['ai', 'av'])).toMatch(/AV/);
    expect(Object.keys(prunePicks(picks, ['ai']))).toEqual(['ai']);
    expect(formatDepartmentProducts(picks)).toBe('MatrixIQ, Other: Custom bot');
  });
});
