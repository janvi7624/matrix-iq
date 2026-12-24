// Runs before every test file (vitest.config.mts setupFiles).
//
// Unit tests must never reach the application's real database
// (docs/enterprise-saas-audit.md §17). db/config/config.js loads .env.local
// with dotenv, which never overwrites a variable that is already set — so
// setting DATABASE_URL here, first, means a test that forgets to fake the
// database gets "connection refused" from a port nothing listens on, instead
// of silently querying the live database. Database tests (*.db.test.ts) use
// their own TEST_*_DATABASE_URL variables and are unaffected.
//
// The value already in the environment (a shell variable), if any, is kept in
// UNIT_TEST_APP_DATABASE_URL so the database tests can still refuse to run
// against the application's own database.

export const NEVER_CONNECTS = 'postgres://unit-test:unit-test@127.0.0.1:1/unit_tests_never_connect';

if (process.env.DATABASE_URL && process.env.DATABASE_URL !== NEVER_CONNECTS && !process.env.UNIT_TEST_APP_DATABASE_URL) {
  process.env.UNIT_TEST_APP_DATABASE_URL = process.env.DATABASE_URL;
}
process.env.DATABASE_URL = NEVER_CONNECTS;

// Rate limits and lockouts default to the database (lib/platform/rateLimits.ts),
// which unit tests never reach: they count in memory instead. Tests of the
// database store switch it back themselves.
process.env.RATE_LIMIT_STORE = 'memory';
