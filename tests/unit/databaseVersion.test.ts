import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { query, authenticate } = vi.hoisted(() => ({ query: vi.fn(), authenticate: vi.fn() }));
vi.mock('@/lib/db', () => ({ sequelize: { query, authenticate } }));

import { GET } from '@/app/api/health/route';
import { resetDatabaseVersionCache } from '@/lib/databaseVersion';

const NAMES = ['001-first.js', '002-second.js'];
const health = async () => { const res = await GET(); return { status: res.status, body: await res.json() }; };

beforeEach(() => {
  resetDatabaseVersionCache();
  query.mockReset();
  authenticate.mockReset().mockResolvedValue(undefined);
  vi.stubEnv('MX_DB_MIGRATIONS', NAMES.join(','));
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('/api/health: is the database up to date', () => {
  it('true when every migration of this build has run, also when the database is ahead', async () => {
    query.mockResolvedValue([...NAMES, '003-newer.js'].map((name) => ({ name })));
    expect(await health()).toMatchObject({ status: 200, body: { status: 'ok', db: 'ok', databaseUpToDate: true } });
  });

  it('false when one is missing, and never says which', async () => {
    query.mockResolvedValue([{ name: NAMES[0] }]);
    const { status, body } = await health();
    expect(status).toBe(200);
    expect(body).toEqual({ status: 'ok', db: 'ok', databaseUpToDate: false, time: expect.any(String) });
  });

  it('"unknown" with 200, and no error text, when the check fails', async () => {
    query.mockRejectedValue(new Error('permission denied for table SequelizeMeta'));
    const { status, body } = await health();
    expect(status).toBe(200);
    expect(body).toEqual({ status: 'ok', db: 'ok', databaseUpToDate: 'unknown', time: expect.any(String) });
  });

  it('"unknown" when the build has no list, or the database does not answer in time', async () => {
    vi.stubEnv('MX_DB_MIGRATIONS', '');
    expect((await health()).body.databaseUpToDate).toBe('unknown');
    expect(query).not.toHaveBeenCalled();

    resetDatabaseVersionCache();
    vi.stubEnv('MX_DB_MIGRATIONS', NAMES.join(','));
    vi.useFakeTimers();
    query.mockReturnValue(new Promise(() => {}));
    const waiting = health();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await waiting).toMatchObject({ status: 200, body: { databaseUpToDate: 'unknown' } });
  });

  it('asks the database once a minute at most, however many visitors there are', async () => {
    vi.useFakeTimers();
    query.mockResolvedValue(NAMES.map((name) => ({ name })));
    await Promise.all([health(), health(), health()]);
    await health();
    expect(query).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_001);
    await health();
    expect(query).toHaveBeenCalledTimes(2);
  });
});
