import { describe, expect, it } from 'vitest';
import { activeKeys, buildOverrideMap, isDiscontinued } from '@/lib/catalogOverrides';

describe('discontinued catalog models', () => {
  const map = buildOverrideMap([
    { catalog: 'robotics', productKey: 'T8', name: null, fields: { discontinued: true } },
    { catalog: 'robotics', productKey: 'T9', name: null, fields: { customerPrice: 1 } }
  ]);
  it('hides only discontinued keys of that catalog', () => {
    expect(isDiscontinued('robotics', 'T8', map)).toBe(true);
    expect(isDiscontinued('led', 'T8', map)).toBe(false);
    expect(activeKeys('robotics', ['T8', 'T9', 'T10'], map)).toEqual(['T9', 'T10']);
  });
});
