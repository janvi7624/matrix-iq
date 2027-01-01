import { describe, expect, it } from 'vitest';
import { sampleImageFor } from '../../lib/sampleProductImages';
import { interiorProductCategory } from '../../lib/imd/productSync';

describe('sampleImageFor', () => {
  it('matches by name first, then interior item type, then a generic picture', () => {
    expect(sampleImageFor('3-door Wardrobe')).toBe('/samples/products/wardrobe.svg');
    expect(sampleImageFor('PTZ Camera 20x')).toBe('/samples/products/camera.svg');
    expect(sampleImageFor('Base unit 600', 'cabinet')).toBe('/samples/products/cabinet.svg');
    expect(sampleImageFor('Something', 'service')).toBe('/samples/products/service.svg');
    expect(sampleImageFor('Something')).toBe('/samples/products/product.svg');
  });
});

describe('interiorProductCategory', () => {
  it('groups interior products under "Interior"', () => {
    expect(interiorProductCategory('Kitchen')).toBe('Interior · Kitchen');
    expect(interiorProductCategory('  ')).toBe('Interior');
  });
});
