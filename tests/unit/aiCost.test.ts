import { describe, it, expect } from 'vitest';
import { costUsd, retentionUntil, sumNumeric, toNumber } from '../../lib/ai/cost';

// Cost arithmetic and the DECIMAL-as-string trap. Pure functions, no
// provider and no database — the formula and the parsing are the only
// things under test.

describe('DECIMAL-as-string handling', () => {
  it('parses the string form Postgres actually returns', () => {
    expect(toNumber('0.600')).toBe(0.6);
    expect(toNumber(0.6)).toBe(0.6);
  });

  it('yields 0 for junk instead of poisoning a total with NaN', () => {
    expect(toNumber(null)).toBe(0);
    expect(toNumber(undefined)).toBe(0);
    expect(toNumber('')).toBe(0);
    expect(toNumber('0.50.25')).toBe(0);
    expect(toNumber(Number.NaN)).toBe(0);
  });

  it('sums string decimals numerically — the bug `+` would cause', () => {
    // Raw: '0.5' + '0.25' === '0.50.25', and Number of that is NaN.
    expect(sumNumeric(['0.5', '0.25'])).toBe(0.75);
    expect(sumNumeric(['10', '9'])).toBe(19);
  });

  it('orders by value, not lexically', () => {
    // '10' >= '9' is FALSE as strings. Parsed, it is true.
    expect(toNumber('10') > toNumber('9')).toBe(true);
  });
});

describe('cost', () => {
  it('computes per-million-token cost and rounds to the column scale', () => {
    const cost = costUsd({ promptTokens: 8300, completionTokens: 900 }, { inputPerMTok: 4, outputPerMTok: 20 });
    // 8300/1e6*4 = 0.0332 ; 900/1e6*20 = 0.018 ; total 0.0512
    expect(cost).toBeCloseTo(0.0512, 6);
  });

  it('reports 0 — not NaN — when a provider has no configured pricing', () => {
    expect(costUsd({ promptTokens: 1000, completionTokens: 100 }, undefined)).toBe(0);
  });

  it('parses string rates, since config may round-trip through the DB', () => {
    const cost = costUsd(
      { promptTokens: 1_000_000, completionTokens: 0 },
      { inputPerMTok: '4.00' as unknown as number, outputPerMTok: 0 }
    );
    expect(cost).toBe(4);
  });
});

describe('retention stamping', () => {
  it('stamps today + retentionDays', () => {
    expect(retentionUntil(new Date('2026-11-17T10:00:00Z'), 90)).toBe('2027-02-15');
  });

  it('crosses a month and a year boundary correctly', () => {
    expect(retentionUntil(new Date('2026-12-31T23:00:00Z'), 1)).toBe('2027-01-01');
  });

  it('treats a nonsense retention as 0 days rather than producing an invalid date', () => {
    expect(retentionUntil(new Date('2026-11-17T00:00:00Z'), -5)).toBe('2026-11-17');
    expect(retentionUntil(new Date('2026-11-17T00:00:00Z'), Number.NaN)).toBe('2026-11-17');
  });
});
