import { describe, expect, it } from 'vitest';
import { hasExternalTeam, parseExternalTeam } from '@/lib/externalTechnicalTeam';

describe('external technical team', () => {
  it('accepts a valid contact, email optional', () => {
    const r = parseExternalTeam([{ name: 'QA_TEST_ Ravi', company: 'QA_TEST_ AV Co', phone: '+91 98765 43210', email: '' }]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(hasExternalTeam(r.value)).toBe(true);
  });
  it('rejects missing company / bad phone / bad email', () => {
    expect(parseExternalTeam([{ name: 'A', company: '', phone: '9876543210' }]).ok).toBe(false);
    expect(parseExternalTeam([{ name: 'A', company: 'B', phone: '12' }]).ok).toBe(false);
    expect(parseExternalTeam([{ name: 'A', company: 'B', phone: '9876543210', email: 'x' }]).ok).toBe(false);
  });
  it('empty list clears', () => {
    const r = parseExternalTeam([]);
    expect(r.ok && r.value.length === 0).toBe(true);
    expect(hasExternalTeam([])).toBe(false);
  });
});
