import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Rate limits and lockouts kept in the database (docs/enterprise-saas-audit.md §20).
//
// The database store runs here against a fake that keeps rows in memory and
// records every statement, so the tests can check both what it does and the
// SQL it sends. The real locking is checked against Postgres by
// rateLimits.db.test.ts (in CI).

interface Row {
  id: number;
  bucket: string;
  hit_at: Date;
}

const st = vi.hoisted(() => ({
  rows: [] as { id: number; bucket: string; hit_at: Date }[],
  nextId: 1,
  log: [] as { sql: string; replacements: Record<string, unknown>; tx: object | null }[],
  fail: false,
  chain: Promise.resolve() as Promise<unknown>,
  // Platform store, for the route tests.
  users: new Map<string, Record<string, unknown>>(),
  passwordChecks: 0,
  passwordOk: false,
  viewer: null as null | { id: string; email: string; name: string; role: string },
  demoIngested: 0
}));

function fakeQuery(sql: string, opts: { replacements?: Record<string, unknown>; transaction?: object } = {}): unknown {
  const r = opts.replacements ?? {};
  st.log.push({ sql, replacements: r, tx: opts.transaction ?? null });
  if (st.fail) throw new Error('connect ECONNREFUSED');
  const inList = (v: unknown) => (Array.isArray(v) ? v : [v]) as unknown[];
  if (sql.startsWith('SELECT pg_advisory_xact_lock(hashtextextended(:bucket, 0))')) return [];
  if (sql.startsWith('DELETE FROM platform_rate_limit_hits WHERE bucket IN (:buckets) AND hit_at <= :since')) {
    const b = inList(r.buckets);
    st.rows = st.rows.filter((x) => !(b.includes(x.bucket) && x.hit_at <= (r.since as Date)));
    return [];
  }
  if (sql.startsWith('SELECT bucket, count(*)::int AS n FROM platform_rate_limit_hits WHERE bucket IN (:buckets) AND hit_at > :since GROUP BY bucket')) {
    const b = inList(r.buckets);
    const counts = new Map<string, number>();
    for (const x of st.rows) if (b.includes(x.bucket) && x.hit_at > (r.since as Date)) counts.set(x.bucket, (counts.get(x.bucket) ?? 0) + 1);
    return [...counts].map(([bucket, n]) => ({ bucket, n }));
  }
  if (sql.startsWith('INSERT INTO platform_rate_limit_hits (bucket, hit_at) SELECT b, :at FROM unnest(ARRAY[:buckets]::text[]) AS b RETURNING id')) {
    return inList(r.buckets).map((bucket) => {
      const row = { id: st.nextId++, bucket: bucket as string, hit_at: r.at as Date };
      st.rows.push(row);
      return { id: String(row.id) };
    });
  }
  if (sql.startsWith('DELETE FROM platform_rate_limit_hits WHERE id IN (:ids)')) {
    const ids = inList(r.ids).map(Number);
    st.rows = st.rows.filter((x) => !ids.includes(x.id));
    return [];
  }
  if (sql.startsWith('DELETE FROM platform_rate_limit_hits WHERE bucket IN (:buckets)')) {
    const b = inList(r.buckets);
    st.rows = st.rows.filter((x) => !b.includes(x.bucket));
    return [];
  }
  if (sql.startsWith('DELETE FROM platform_rate_limit_hits WHERE hit_at < :before')) {
    st.rows = st.rows.filter((x) => x.hit_at >= (r.before as Date));
    return [];
  }
  throw new Error(`unexpected SQL: ${sql}`);
}

vi.mock('../../lib/db', () => ({
  isUuid: () => true,
  db: {},
  sequelize: {
    query: async (sql: string, opts?: { replacements?: Record<string, unknown>; transaction?: object }) => fakeQuery(sql, opts),
    // One transaction at a time, like the advisory locks make it for one key.
    transaction: (fn: (t: object) => Promise<unknown>) => {
      const run = st.chain.then(() => fn({ tx: true }));
      st.chain = run.catch(() => undefined);
      return run;
    }
  }
}));

vi.mock('../../lib/platform/store', () => ({
  findPlatformUserByEmail: async (email: string) => [...st.users.values()].find((u) => u.email === email) ?? null,
  findPlatformUserById: async (id: string) => st.users.get(id) ?? null,
  logPlatformAction: async () => undefined,
  setPlatformTotpSecret: async () => undefined,
  touchPlatformLogin: async () => undefined,
  enablePlatformTotp: async () => undefined,
  claimPlatformTotpStep: async () => true
}));

vi.mock('../../lib/passwords', () => ({
  verifyPassword: async () => {
    st.passwordChecks++;
    await new Promise((r) => setTimeout(r, 5));
    return st.passwordOk;
  },
  hashPassword: async (p: string) => `h:${p}`
}));

vi.mock('../../lib/demoRequestIntake', () => ({
  ingestDemoRequest: async () => {
    st.demoIngested++;
    return { ok: true };
  }
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));

process.env.PLATFORM_SESSION_SECRET = 'rate-limit-test-secret-0123456789';

const rl = await import('../../lib/platform/rateLimits');

const RULE = { max: 3, windowMs: 60_000 };
const T = 1_700_000_000_000;

function reset(store: 'memory' | 'database') {
  process.env.RATE_LIMIT_STORE = store;
  rl.__resetRateLimitsForTests();
  st.rows = [];
  st.nextId = 1;
  st.log = [];
  st.fail = false;
  st.chain = Promise.resolve();
}

afterEach(() => {
  process.env.RATE_LIMIT_STORE = 'memory';
  vi.useRealTimers();
});

describe('RATE_LIMIT_STORE', () => {
  it('defaults to the database, accepts memory, and refuses anything else', () => {
    expect(rl.rateLimitStore({})).toBe('database');
    expect(rl.rateLimitStore({ RATE_LIMIT_STORE: '' })).toBe('database');
    expect(rl.rateLimitStore({ RATE_LIMIT_STORE: ' Database ' })).toBe('database');
    expect(rl.rateLimitStore({ RATE_LIMIT_STORE: 'memory' })).toBe('memory');
    expect(() => rl.rateLimitStore({ RATE_LIMIT_STORE: 'redis' })).toThrow(/database" or "memory/);
  });

  it('a bad value refuses the attempt instead of letting it through', async () => {
    process.env.RATE_LIMIT_STORE = 'memroy';
    await expect(rl.takeRateLimitSlots(['k'], RULE)).rejects.toThrow(/RATE_LIMIT_STORE/);
  });

  it('refuses a rule with no keys, a bad max, or a window over a day', async () => {
    reset('memory');
    await expect(rl.takeRateLimitSlots([], RULE)).rejects.toThrow(/at least one key/);
    await expect(rl.takeRateLimitSlots(['k'], { max: 0, windowMs: 1000 })).rejects.toThrow(/max/);
    await expect(rl.takeRateLimitSlots(['k'], { max: 1.5, windowMs: 1000 })).rejects.toThrow(/max/);
    await expect(rl.takeRateLimitSlots(['k'], { max: 1, windowMs: rl.MAX_WINDOW_MS + 1 })).rejects.toThrow(/24 hours/);
  });
});

describe('the table never holds an email or IP address', () => {
  it('stores the SHA-256 of the key, which the migration’s CHECK accepts', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const migration = require('../../db/migrations/20261227100000-platform-rate-limits.js') as { BUCKET_RE: string };
    const bucket = rl.rateLimitBucket('email:ops@example.com');
    expect(bucket).toMatch(new RegExp(migration.BUCKET_RE));
    const { createHash } = await import('node:crypto');
    expect(bucket).toBe(createHash('sha256').update('email:ops@example.com').digest('hex'));
    expect(rl.rateLimitBucket('email:other@example.com')).not.toBe(bucket);
    expect(new RegExp(migration.BUCKET_RE).test('email:ops@example.com')).toBe(false);
  });

  it('no statement the database store sends carries the raw key', async () => {
    reset('database');
    const ticket = await rl.takeRateLimitSlots(['email:ops@example.com', 'ip:203.0.113.9'], RULE, T);
    await ticket!.release();
    await ticket!.clear();
    await rl.pruneRateLimitHits(T);
    const sent = JSON.stringify(st.log);
    expect(sent).not.toContain('ops@example.com');
    expect(sent).not.toContain('203.0.113.9');
    expect(st.log.length).toBeGreaterThan(4);
  });
});

describe.each(['memory', 'database'] as const)('the %s store', (store) => {
  beforeEach(() => reset(store));

  it('allows max attempts in the window, then refuses until the window moves on', async () => {
    for (let i = 0; i < 3; i++) expect(await rl.takeRateLimitSlots(['a'], RULE, T + i)).not.toBeNull();
    expect(await rl.takeRateLimitSlots(['a'], RULE, T + 10)).toBeNull();
    expect(await rl.takeRateLimitSlots(['b'], RULE, T + 10)).not.toBeNull();
    expect(await rl.takeRateLimitSlots(['a'], RULE, T + 60_001)).not.toBeNull();
  });

  it('takes a slot on every key or on none', async () => {
    for (let i = 0; i < 3; i++) await rl.takeRateLimitSlots(['email:x'], RULE, T);
    // The IP still has room, but the email is full: nothing is taken for the IP.
    expect(await rl.takeRateLimitSlots(['email:x', 'ip:1'], RULE, T)).toBeNull();
    for (let i = 0; i < 3; i++) expect(await rl.takeRateLimitSlots(['ip:1'], RULE, T)).not.toBeNull();
    expect(await rl.takeRateLimitSlots(['ip:1'], RULE, T)).toBeNull();
  });

  it('release gives back only that attempt; clear forgets the keys', async () => {
    const first = await rl.takeRateLimitSlots(['a', 'b'], RULE, T);
    await rl.takeRateLimitSlots(['a'], RULE, T);
    const third = await rl.takeRateLimitSlots(['a'], RULE, T);
    expect(await rl.takeRateLimitSlots(['a'], RULE, T)).toBeNull();
    await third!.release();
    expect(await rl.takeRateLimitSlots(['a'], RULE, T)).not.toBeNull();
    expect(await rl.takeRateLimitSlots(['a'], RULE, T)).toBeNull();
    await first!.clear();
    for (let i = 0; i < 3; i++) expect(await rl.takeRateLimitSlots(['a'], RULE, T)).not.toBeNull();
  });

  it('parallel attempts never get more than max slots', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => rl.takeRateLimitSlots(['burst'], RULE, T)));
    expect(results.filter(Boolean)).toHaveLength(3);
  });
});

describe('the database store', () => {
  beforeEach(() => reset('database'));

  it('locks every bucket, in a fixed order, before counting, inside one transaction', async () => {
    await rl.takeRateLimitSlots(['ip:9', 'email:a'], RULE, T);
    const locks = st.log.filter((l) => l.sql.includes('pg_advisory_xact_lock'));
    const count = st.log.findIndex((l) => l.sql.startsWith('SELECT bucket, count(*)'));
    const insert = st.log.findIndex((l) => l.sql.startsWith('INSERT INTO platform_rate_limit_hits'));
    expect(locks.map((l) => l.replacements.bucket)).toEqual([rl.rateLimitBucket('email:a'), rl.rateLimitBucket('ip:9')].sort());
    expect(st.log.lastIndexOf(locks[1])).toBeLessThan(count);
    expect(count).toBeLessThan(insert);
    for (const i of [st.log.indexOf(locks[0]), st.log.indexOf(locks[1]), count, insert]) expect(st.log[i].tx).toEqual({ tx: true });
  });

  it('counts only inside the window and trims that key’s older rows', async () => {
    await rl.takeRateLimitSlots(['a'], RULE, T);
    await rl.takeRateLimitSlots(['a'], RULE, T + 70_000);
    const count = st.log.filter((l) => l.sql.startsWith('SELECT bucket, count(*)')).at(-1)!;
    expect((count.replacements.since as Date).getTime()).toBe(T + 70_000 - RULE.windowMs);
    expect(st.rows).toHaveLength(1);
  });

  it('a database error refuses the attempt (fail closed)', async () => {
    st.fail = true;
    await expect(rl.takeRateLimitSlots(['a'], RULE, T)).rejects.toThrow(/ECONNREFUSED/);
  });

  it('pruning deletes attempts older than a day', async () => {
    await rl.takeRateLimitSlots(['old'], RULE, T - rl.MAX_WINDOW_MS - 1);
    await rl.takeRateLimitSlots(['new'], RULE, T - 1000);
    await rl.pruneRateLimitHits(T);
    expect(st.rows.map((r: Row) => r.bucket)).toEqual([rl.rateLimitBucket('new')]);
  });

  it('the hourly prune runs once per process and reports errors', async () => {
    vi.useFakeTimers();
    const log = vi.fn();
    rl.startRateLimitPrune(log);
    rl.startRateLimitPrune(log);
    st.fail = true;
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(st.log.filter((l) => l.sql.startsWith('DELETE FROM platform_rate_limit_hits WHERE hit_at < :before'))).toHaveLength(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('[rate-limits] could not delete old attempts'));
  });
});

describe('counts survive a restart and are shared by every instance', () => {
  it('database: a restarted process, and a second instance, still see the earlier attempts', async () => {
    reset('database');
    for (let i = 0; i < 3; i++) await rl.takeRateLimitSlots(['email:x'], RULE, T);
    rl.__resetRateLimitsForTests(); // a restart: this process's memory is gone
    expect(await rl.takeRateLimitSlots(['email:x'], RULE, T)).toBeNull();
    vi.resetModules(); // a second instance: fresh module, same database
    const other = await import('../../lib/platform/rateLimits');
    expect(await other.takeRateLimitSlots(['email:x'], RULE, T)).toBeNull();
  });

  it('memory (the old behaviour, still available): a restart forgets them', async () => {
    reset('memory');
    for (let i = 0; i < 3; i++) await rl.takeRateLimitSlots(['email:x'], RULE, T);
    rl.__resetRateLimitsForTests();
    expect(await rl.takeRateLimitSlots(['email:x'], RULE, T)).not.toBeNull();
  });
});

/* ------------------------------- routes ------------------------------- */

const { createPlatformToken, PLATFORM_COOKIE } = await import('../../lib/platform/session');
const { totpAt } = await import('../../lib/platform/totp');
const SECRET = 'JBSWY3DPEHPK3PXP';
const USER = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'owner@nanta.test',
  name: 'Owner',
  platform_role: 'owner',
  password_hash: 'h',
  totp_secret: SECRET,
  totp_enabled: true,
  status: 'active'
};
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });

describe.each(['memory', 'database'] as const)('Platform sign-in routes (%s store)', (store) => {
  beforeEach(() => {
    reset(store);
    st.users = new Map([[USER.id, { ...USER }]]);
    st.passwordChecks = 0;
    st.passwordOk = false;
  });

  it('login: ten parallel wrong passwords reach the password check at most five times', async () => {
    const { POST } = await import('../../app/api/platform/auth/login/route');
    const res = await Promise.all(Array.from({ length: 10 }, () => POST(post('/api/platform/auth/login', { email: USER.email, password: 'guess' }, { 'x-forwarded-for': '198.51.100.1' }))));
    expect(st.passwordChecks).toBe(5);
    expect(res.filter((r) => r.status === 401)).toHaveLength(5);
    expect(res.filter((r) => r.status === 429)).toHaveLength(5);
  });

  it('login: a right password resets the count', async () => {
    const { POST } = await import('../../app/api/platform/auth/login/route');
    const call = () => POST(post('/api/platform/auth/login', { email: USER.email, password: 'p' }, { 'x-forwarded-for': '198.51.100.2' }));
    for (let i = 0; i < 4; i++) expect((await call()).status).toBe(401);
    st.passwordOk = true;
    expect((await call()).status).toBe(200);
    st.passwordOk = false;
    for (let i = 0; i < 5; i++) expect((await call()).status).toBe(401);
    expect((await call()).status).toBe(429);
  });

  it('two-factor: wrong codes count, a right one does not', async () => {
    const { POST } = await import('../../app/api/platform/auth/verify/route');
    const pending = await createPlatformToken({ id: USER.id, email: USER.email, role: 'owner' }, 'mfa');
    const right = totpAt(SECRET, Date.now());
    const wrong = right === '000000' ? '111111' : '000000';
    const call = (code: string) => POST(post('/api/platform/auth/verify', { code }, { cookie: `${PLATFORM_COOKIE}=${pending}`, 'x-forwarded-for': '198.51.100.3' }));
    for (let i = 0; i < 4; i++) expect((await call(wrong)).status).toBe(401);
    expect((await call(right)).status).toBe(200);
    expect((await call(wrong)).status).toBe(401); // the fifth counted attempt
    expect((await call(wrong)).status).toBe(429);
  });
});

describe('step-up counts only wrong passwords and codes', () => {
  beforeEach(() => {
    reset('memory');
    st.users = new Map([[USER.id, { ...USER, totp_secret: null, totp_enabled: false }]]);
  });

  it('answers that are not a wrong guess give the attempt back; wrong ones lock after five', async () => {
    const { POST } = await import('../../app/api/platform/auth/step-up/route');
    const full = await createPlatformToken({ id: USER.id, email: USER.email, role: 'owner' }, 'full');
    const call = (body: unknown) => POST(post('/api/platform/auth/step-up', body, { cookie: `${PLATFORM_COOKIE}=${full}`, 'x-forwarded-for': '198.51.100.4' }));
    for (let i = 0; i < 8; i++) expect((await call({ code: '123456' })).status).toBe(409); // "set up two-factor first"
    st.passwordOk = false;
    for (let i = 0; i < 5; i++) expect((await call({ action: 'setup', password: 'nope' })).status).toBe(401);
    expect((await call({ action: 'setup', password: 'nope' })).status).toBe(429);
  });
});

describe('the public demo-request form', () => {
  beforeEach(() => reset('database'));

  it('allows five per IP per hour, counted in the shared store', async () => {
    const { POST } = await import('../../app/api/public/demo-request/route');
    const call = (ip: string) => POST(post('/api/public/demo-request', { name: '' }, { 'x-forwarded-for': ip }));
    for (let i = 0; i < 5; i++) expect((await call('203.0.113.7')).status).toBe(400);
    expect((await call('203.0.113.7')).status).toBe(429);
    expect((await call('203.0.113.8')).status).toBe(400);
    expect(st.rows.some((r: Row) => r.bucket === rl.rateLimitBucket('demo-request:203.0.113.7'))).toBe(true);
  }, 30_000);
});
