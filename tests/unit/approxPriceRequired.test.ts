import { describe, expect, it } from 'vitest';
import { parseRequiredApproxPrice } from '@/lib/projectIntake';

describe('parseRequiredApproxPrice', () => {
  it('accepts a positive price, number or numeric string', () => {
    expect(parseRequiredApproxPrice(500000)).toBe(500000);
    expect(parseRequiredApproxPrice('250000')).toBe(250000);
    expect(parseRequiredApproxPrice('12,50,000')).toBe(1250000);
  });
  it('rejects 0, blank, null, NA and negatives', () => {
    for (const v of [0, '0', '', '  ', null, undefined, 'NA', 'N/A', -5, '-1', NaN]) {
      expect(parseRequiredApproxPrice(v)).toBeUndefined();
    }
  });
});
