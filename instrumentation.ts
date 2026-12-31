// Next's server-startup hook: register() is called once per server instance,
// before it begins handling requests (node_modules/next/dist/docs/01-app/
// 02-guides/instrumentation.md).
//
// Used here for one thing only — arming the Daily Report sweep timer, so
// reminders and warnings go out on their own instead of waiting for somebody
// to press "Run Live Sweep". See lib/dailyReportAutoSweep.ts for why an
// in-process timer is acceptable for this particular job.
//
// Imports are dynamic so the edge runtime never pulls in Sequelize, and the
// timers only get set. The one thing awaited is the dedicated-database routing
// snapshot: no request can be served correctly before it (15 s at most).
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  // Dedicated databases (DEDICATED_DATABASES): load which organizations have
  // one before the first request. Until it has loaded, organization queries
  // refuse to run instead of guessing the database. A failure is logged and
  // the next request tries again.
  const { dedicatedDatabasesEnabled, ensureRoutingSnapshot } = await import('./lib/infrastructure/databaseRouter');
  if (dedicatedDatabasesEnabled()) {
    await ensureRoutingSnapshot().catch((err) => console.error('[db-router] initial routing snapshot failed:', (err as Error)?.message));
  }
  const { startDailyReportAutoSweep } = await import('./lib/dailyReportAutoSweep');
  startDailyReportAutoSweep();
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
  // Consent reports to Obedien that did not get through the first time
  // (lib/obedien/reports.ts). Only sets a timer, and only when Obedien is set up.
  const { startObedienReports } = await import('./lib/obedien/reports');
  startObedienReports();
}
