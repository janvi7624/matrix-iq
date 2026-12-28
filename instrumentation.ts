// Next's server-startup hook: register() is called once per server instance,
// before it begins handling requests (node_modules/next/dist/docs/01-app/
// 02-guides/instrumentation.md).
//
// Used here for one thing only — arming the Daily Report sweep timer, so
// reminders and warnings go out on their own instead of waiting for somebody
// to press "Run Live Sweep". See lib/dailyReportAutoSweep.ts for why an
// in-process timer is acceptable for this particular job.
//
// Nothing here is awaited on the critical path: the import is dynamic so the
// edge runtime never pulls in Sequelize, and startDailyReportAutoSweep only
// sets a timer and returns. register() blocking would delay every boot.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { startDailyReportAutoSweep } = await import('./lib/dailyReportAutoSweep');
  startDailyReportAutoSweep();
  // Dedicated databases (DEDICATED_DATABASES): load which organizations have
  // one before the first request, in the background. Until it has loaded,
  // organization queries refuse to run instead of guessing the database.
  const { dedicatedDatabasesEnabled, ensureRoutingSnapshot } = await import('./lib/infrastructure/databaseRouter');
  if (dedicatedDatabasesEnabled()) {
    ensureRoutingSnapshot().catch((err) => console.error('[db-router] initial routing snapshot failed:', (err as Error)?.message));
  }
  // The Platform audit chain's head, written to the server log daily: a copy
  // outside the database, so entries cut off the end can be detected
  // (lib/platform/auditCheckpoint.ts). Only sets a timer.
  const [{ startAuditHeadLog }, { platformAuditHead }] = await Promise.all([import('./lib/platform/auditCheckpoint'), import('./lib/platform/store')]);
  startAuditHeadLog(platformAuditHead);
  // Rate limits and lockouts (lib/platform/rateLimits.ts): a bad
  // RATE_LIMIT_STORE is reported now (sign-ins would refuse to run with it),
  // and attempts older than a day are deleted hourly. Only sets a timer.
  const { rateLimitStore, startRateLimitPrune } = await import('./lib/platform/rateLimits');
  try {
    rateLimitStore();
  } catch (err) {
    console.error('[rate-limits]', (err as Error).message);
  }
  startRateLimitPrune();
  // Daily reminders to the admins of an organization whose trial or
  // subscription ended, then the stop (lib/platform/serviceEndSweep.ts).
  const { startServiceEndSweep } = await import('./lib/platform/serviceEndSweep');
  startServiceEndSweep();
}
