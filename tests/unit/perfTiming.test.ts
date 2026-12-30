import { describe, expect, it } from 'vitest';
import { coverage, longestChain, shapeOf } from '@/lib/perfTiming';

describe('perf timing', () => {
  it('counts overlapping queries once', () => {
    expect(coverage([[0, 10], [5, 12], [20, 25]])).toEqual({ ms: 17, stretches: 2 });
  });
  it('finds the longest one-after-another chain', () => {
    expect(longestChain([[0, 10], [0, 10], [10, 20], [12, 30], [31, 40]])).toBe(3);
    expect(longestChain([])).toBe(0);
  });
  it('never carries a value from the SQL', () => {
    expect(shapeOf(`SELECT "id" FROM "public"."users" AS "User" WHERE "email" = 'a@b.com'`)).toBe('SELECT users');
    expect(shapeOf('BEGIN')).toBe('BEGIN');
  });
});
