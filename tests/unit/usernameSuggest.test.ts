import { describe, expect, it } from 'vitest';
import { suggestUsername, usernameNamePart } from '@/lib/usernameSuggest';

describe('username suggestion', () => {
  it('org.first.last', () => {
    expect(suggestUsername('nanta', 'Ravi Sharma')).toBe('nanta.ravi.sharma');
    expect(suggestUsername('Allbotix', 'Ravi')).toBe('allbotix.ravi');
  });
  it('uses first + last word, drops middle names and symbols', () => {
    expect(usernameNamePart("  Ravi Kumar O'Sharma ")).toBe('ravi.sharma');
  });
  it('keeps long names short', () => {
    const part = usernameNamePart('Venkatasubramanian Krishnamoorthy');
    expect(part).toBe('venkatasubram.k');
    expect(part.length).toBeLessThanOrEqual(15);
  });
  it('empty name gives nothing', () => {
    expect(suggestUsername('nanta', '  ')).toBe('');
  });
});
