import { describe, expect, it } from 'vitest';
import { fingerprint, sameData, type DataFingerprint } from '@/lib/infrastructure/connectionChange';

const fp = (users: number, hash = 'h', orgExists = true): DataFingerprint => ({ orgExists, users, hash });

describe('sameData (Edit database URL on a live organization)', () => {
  it('accepts the same users at the new address', () => {
    expect(sameData(fp(12, 'abc'), fp(12, 'abc'))).toBeNull();
  });
  it('refuses a database without this organization', () => {
    expect(sameData(fp(12), fp(0, 'x', false))).toMatch(/does not contain this organization/);
  });
  it('refuses different users (another or an empty database)', () => {
    expect(sameData(fp(12, 'abc'), fp(12, 'def'))).toMatch(/different data/);
    expect(sameData(fp(12, 'abc'), fp(0, 'abc'))).toMatch(/different data/);
  });
  it('when the old connection no longer works, needs the organization and its users', () => {
    expect(sameData(null, fp(3))).toBeNull();
    expect(sameData(null, fp(0))).toMatch(/no users/);
  });
});

describe('fingerprint', () => {
  it('reads the organization row and a users fingerprint, scoped by parameter', async () => {
    const calls: { sql: string; params?: unknown[] }[] = [];
    const client = {
      query: async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params });
        return /FROM organizations/.test(sql) ? { rows: [{ '?column?': 1 }] } : { rows: [{ n: 4, h: 'deadbeef' }] };
      }
    };
    expect(await fingerprint(client, 'org-1')).toEqual({ orgExists: true, users: 4, hash: 'deadbeef' });
    expect(calls.every((c) => c.params?.[0] === 'org-1')).toBe(true);
  });
});
