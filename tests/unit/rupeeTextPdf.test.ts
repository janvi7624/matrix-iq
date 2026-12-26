import { describe, expect, it } from 'vitest';
import { rupeeTextPdf } from '../../lib/format';

describe('rupeeTextPdf', () => {
  it('writes every rupee sign as "Rs. "', () => {
    expect(rupeeTextPdf('Table — less discount ₹1,234.50 · GST 12%')).toBe('Table — less discount Rs. 1,234.50 · GST 12%');
    expect(rupeeTextPdf('₹ 100 or ₹200')).toBe('Rs. 100 or Rs. 200');
  });
  it('leaves other text alone', () => {
    expect(rupeeTextPdf('Dome camera, 5 MP')).toBe('Dome camera, 5 MP');
  });
});
