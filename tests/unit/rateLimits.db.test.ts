import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Rate limits in a REAL Postgres (docs/enterprise-saas-audit.md §20): the
// advisory locks really make parallel attempts take turns, the CHECK really
// refuses a raw key, and the SQL runs as written. rateLimits.test.ts checks
// the same store against an in-memory fake.
//
// Opt-in, and never against the app's own database (same rules as
// tenantIsolation.db.test.ts):
//   1. Create an empty Postgres database whose name contains "test".
//   2. Migrate it:  $env:DATABASE_URL = '<test url>'; npx sequelize-cli db:migrate
//   3. $env:TEST_DATABASE_URL = '<test url>'; npx vitest run tests/unit/rateLimits.db.test.ts
// Without TEST_DATABASE_URL the suite is skipped. CI sets it.

const TEST_URL = process.env.TEST_DATABASE_URL || '';

function refusal(): string | null {
  if (!TEST_URL) return 'TEST_DATABASE_URL is not set';
  let test: URL;
  try {
    test = new URL(TEST_URL);
  } catch {
    return 'TEST_DATABASE_URL is not a URL';
  }
  const dbName = test.pathname.replace(/^\//, '');
  if (!/test/i.test(dbName)) return `database "${dbName}" does not contain "test" in its name`;
  const app = process.env.UNIT_TEST_APP_DATABASE_URL;
  if (app) {
    try {
      const a = new URL(app);
      if (a.hostname === test.hostname && a.port === test.port && a.pathname === test.pathname) return 'TEST_DATABASE_URL points at the same database as DATABASE_URL';
    } catch {
      /* unparsable: cannot be the same database */
    }
  }
  return null;
}

const refused = refusal();
if (refused && TEST_URL) throw new Error(`Refusing to run the rate-limit database suite: ${refused}.`);

type RateLimits = typeof import('../../lib/platform/rateLimits');
type Db = typeof import('../../lib/db');

describe.skipIf(Boolean(refused))('rate limits against a real database', () => {
  let rl: RateLimits;
  let dbm: Db;
  const prefix = `rl-db-test:${Date.now()}:`;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.RATE_LIMIT_STORE = 'database';
    dbm = await import('../../lib/db');
    rl = await import('../../lib/platform/rateLimits');
  });

  afterAll(async () => {
    if (!dbm) return;
    const buckets = ['burst', 'pair-a', 'pair-b', 'release', 'old', 'new'].map((k) => rl.rateLimitBucket(prefix + k));
    await dbm.sharedSequelize.query('DELETE FROM platform_rate_limit_hits WHERE bucket IN (:buckets)', { replacements: { buckets } });
    process.env.RATE_LIMIT_STORE = 'memory';
    await dbm.sharedSequelize.close();
  });

  it('twenty parallel attempts on one key get exactly max slots', async () => {
    const rule = { max: 5, windowMs: 60_000 };
    const results = await Promise.all(Array.from({ length: 20 }, () => rl.takeRateLimitSlots([prefix + 'burst'], rule)));
    expect(results.filter(Boolean)).toHaveLength(5);
    const [row] = (await dbm.sharedSequelize.query('SELECT count(*)::int AS n FROM platform_rate_limit_hits WHERE bucket = :b', {
      type: 'SELECT',
      replacements: { b: rl.rateLimitBucket(prefix + 'burst') }
    })) as { n: number }[];
    expect(row.n).toBe(5);
  });

  it('two keys in opposite orders, in parallel, neither deadlock nor overshoot', async () => {
    const rule = { max: 3, windowMs: 60_000 };
    const a = prefix + 'pair-a';
    const b = prefix + 'pair-b';
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => rl.takeRateLimitSlots(i % 2 ? [a, b] : [b, a], rule)));
    expect(results.filter(Boolean)).toHaveLength(3);
  });

  it('release gives the slot back', async () => {
    const rule = { max: 1, windowMs: 60_000 };
    const t = await rl.takeRateLimitSlots([prefix + 'release'], rule);
    expect(await rl.takeRateLimitSlots([prefix + 'release'], rule)).toBeNull();
    await t!.release();
    expect(await rl.takeRateLimitSlots([prefix + 'release'], rule)).not.toBeNull();
  });

  it('pruning deletes attempts older than a day only', async () => {
    const rule = { max: 5, windowMs: 60_000 };
    await rl.takeRateLimitSlots([prefix + 'old'], rule, Date.now() - rl.MAX_WINDOW_MS - 60_000);
    await rl.takeRateLimitSlots([prefix + 'new'], rule);
    await rl.pruneRateLimitHits();
    const rows = (await dbm.sharedSequelize.query('SELECT bucket FROM platform_rate_limit_hits WHERE bucket IN (:b)', {
      type: 'SELECT',
      replacements: { b: [rl.rateLimitBucket(prefix + 'old'), rl.rateLimitBucket(prefix + 'new')] }
    })) as { bucket: string }[];
    expect(rows.map((r) => r.bucket)).toEqual([rl.rateLimitBucket(prefix + 'new')]);
  });

  it('the CHECK refuses a raw key', async () => {
    await expect(
      dbm.sharedSequelize.query("INSERT INTO platform_rate_limit_hits (bucket) VALUES ('email:someone@example.com')")
    ).rejects.toThrow(/platform_rate_limit_hits_bucket_check/);
  });
});
