import { afterAll, describe, expect, it } from 'vitest';
import { createDedicatedBundle, type DedicatedHandle } from '../../lib/infrastructure/dedicatedBundle';
import { testDatabaseTarget } from '../../lib/infrastructure/connectionTest';
import { schemaIsCurrent } from '../../lib/infrastructure/schemaVersion';
import type { DatabaseTarget } from '../../lib/infrastructure/databaseConfigStore';

// Phase 4 against a REAL second PostgreSQL — opt-in, never the app database.
//
//   1. Create an empty database for this (local Docker / a throwaway instance).
//   2. Migrate it:   $env:DATABASE_URL = '<test url>'; npx sequelize-cli db:migrate
//   3. $env:TEST_DEDICATED_DATABASE_URL = '<test url>'; $env:INFRA_ALLOW_LOCAL_TARGETS = '1'
//      npx vitest run tests/unit/dedicatedDatabase.db.test.ts
//
// Without TEST_DEDICATED_DATABASE_URL the suite is skipped (it was NOT run for
// the Phase 4 report: no second PostgreSQL was available on that machine).

const URL_TEXT = process.env.TEST_DEDICATED_DATABASE_URL || '';

describe.skipIf(!URL_TEXT)('dedicated database (real PostgreSQL)', () => {
  const url = URL_TEXT ? new URL(URL_TEXT) : null;
  process.env.TEST_DEDICATED_DB_PASSWORD = url ? decodeURIComponent(url.password) : '';
  const local = !!url && /^(127\.0\.0\.1|localhost|::1)$/i.test(url.hostname);
  const target: DatabaseTarget | null = url && {
    orgId: '00000000-0000-4000-8000-000000000001',
    version: 1,
    host: url.hostname,
    port: Number(url.port || 5432),
    database: url.pathname.slice(1),
    username: decodeURIComponent(url.username),
    secretRef: 'env:TEST_DEDICATED_DB_PASSWORD',
    caCertRef: null,
    tlsMode: local ? 'disable' : 'require',
    allowPrivateNetwork: local,
    poolMax: 2,
    statementTimeoutMs: 10000,
    schemaVersion: null
  };
  let handle: DedicatedHandle | null = null;
  afterAll(async () => {
    await handle?.close();
  });

  it('the connection test reaches it and reports the schema', async () => {
    const outcome = await testDatabaseTarget(target!);
    expect(outcome.ok, outcome.message).toBe(true);
    expect(outcome.serverVersion).toMatch(/PostgreSQL/);
    expect(schemaIsCurrent(outcome.schemaVersion)).toBe(true);
  });

  it('a dedicated model bundle queries it with the password resolved only at connect time', async () => {
    const events = { failures: 0, successes: 0 };
    handle = createDedicatedBundle(target!, { onConnectFailure: () => void events.failures++, onConnectSuccess: () => void events.successes++ });
    const [row] = (await handle.bundle.sequelize.query('SELECT current_database() AS db', { type: 'SELECT' })) as { db: string }[];
    expect(row.db).toBe(target!.database);
    expect(events.successes).toBeGreaterThan(0);
    // The password must not be RETAINED on the connection config — it is
    // resolved per connect. Asserted on the field itself, not by searching
    // the serialized config for the password text: that config also carries
    // the username and database name, so a password that happens to equal
    // either (CI uses "matrixiq" for all three) failed the substring check
    // even though password was already null.
    const { password } = (handle.bundle.sequelize as unknown as { config: { password: unknown } }).config;
    expect(password ?? null).toBeNull();
  });
});
