import { describe, expect, it } from 'vitest';
import { ownCategories, ownCategoryOf } from '@/lib/catalogBase';

describe('ownCategories', () => {
  it('lists each Product Master category once, A to Z, with "No category" last', () => {
    expect(ownCategories([{ category: 'Wardrobe' }, { category: '' }, { category: ' Sofa ' }, { category: 'Sofa' }, { category: null }])).toEqual(['Sofa', 'Wardrobe', 'No category']);
  });
  it('is empty without products', () => {
    expect(ownCategories([])).toEqual([]);
    expect(ownCategoryOf({ category: '  ' })).toBe('No category');
  });
});
