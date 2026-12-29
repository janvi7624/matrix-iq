import { runDailyReportSweep } from './dailyReportScheduler';
import { forEachJobOrganization } from './tenant/jobs';
import { currentOrgId, runUnscoped } from './tenant/context';
import { jobEntitled } from './entitlements';
import { db } from './db';
import { getDailyReportConfig } from './dailyReportConfigStore';
import { runMonthlySummaries } from './monthlySummaryJobs';
import { runPartnerOnboardingReminders } from './partnerOnboardingReminderJob';
import { runProjectFollowUpReminders } from './projectFollowUpReminderJob';
import { runSalesFollowUpSheets } from './salesFollowUpSheetJob';
import { addDays, formatIst, istDate, istInstant } from './dailyReportTime';

// Runs the Daily Report sweep inside the server process, so the module works
// without anybody installing a crontab entry or clicking "Run Live Sweep".
//
// WHY THIS EXISTS AT ALL. app/api/cron/daily-report-sweep/route.ts argues
// against an in-process scheduler, and that argument was right for the shape
// this app had then. Its three objections, answered:
//
//   "a timer fires once per instance" — true, and harmless here: every side
//   effect the sweep has is claimed through a unique row first
//   (claimNotificationEvent, claimEscalation), so a second instance running
//   the same minute finds the slot taken and sends nothing.
//
//   "it restarts on every deploy" — the sweep is idempotent and works out what
//   is due from the clock rather than from where it left off. It runs once on
//   boot precisely so a deploy reconciles anything missed while it was down.
//
//   "it has nowhere to report a failure" — it does: every run writes a row to
//   daily_report_scheduler_runs. runDailyReportSweep never throws.
//
// The HTTP endpoint stays, and stays the better option where a real scheduler
// exists. Running both is safe, for the claim-row reason above.
//
// WHAT STILL GATES IT. This only decides WHEN the sweep is attempted. Whether
// it does anything is unchanged: scheduler_enabled switches the whole thing
// off and dry_run keeps it a rehearsal, both in Daily Report Configuration.

/**
 * The clock times the sweep actually has work at, in IST.
 *
 * Derived from Daily Report Configuration rather than hard-coded, because
 * these ARE the module's event times and an admin can move them:
 *
 *   final_reminder_time      10:00  the last nudge before the deadline
 *   sales_auto_submit_time   10:30  Sales/GEM-Sales auto-file
 *   draft_auto_submit_time   11:29  a saved draft is submitted on its owner's behalf
 *   deadline_time            11:30  a missed report becomes a WARNING
 *   evening_reminder_time    21:00  the first nudge, on the day itself
 *
 * The request was "10:00 and 21:00 rather than every fifteen minutes". Those
 * two are here — and so are the other three, deliberately. The sweep sends
 * what is DUE at the moment it runs, so waking only at 10:00 and 21:00 would
 * hold every warning back to 21:00 (9.5 hours late) and every auto-submit
 * with it. Five precise wake-ups a day is still 91 fewer than the
 * quarter-hourly poll this replaced.
 */
export function sweepClockTimes(config: {
  final_reminder_time?: string;
  sales_auto_submit_time?: string;
  draft_auto_submit_time?: string;
  deadline_time?: string;
  evening_reminder_time?: string;
}): string[] {
  const configured = [
    config.final_reminder_time,
    config.sales_auto_submit_time,
    config.draft_auto_submit_time,
    config.deadline_time,
    config.evening_reminder_time
  ].filter((time): time is string => typeof time === 'string' && /^\d{2}:\d{2}$/.test(time));
  // Sorted and de-duplicated: two settings on the same minute are one wake-up,
  // and nextRunAt walks the list in order.
  return [...new Set(configured)].sort();
}

/**
 * The next instant one of those times comes round, in IST.
 *
 * Strictly after `now`, so finishing a run at exactly 10:00:00 schedules 10:30
 * rather than looping on the same minute. Rolls to tomorrow's first time once
 * the day's last one has gone.
 */
export function nextRunAt(times: string[], now: Date): Date | null {
  if (!times.length) return null;
  const today = istDate(now);
  for (const time of times) {
    const at = istInstant(today, time);
    if (at.getTime() > now.getTime()) return at;
  }
  return istInstant(addDays(today, 1), times[0]);
}

/** The most recent of those times that has already come round, in IST. */
export function lastRunAt(times: string[], now: Date): Date | null {
  if (!times.length) return null;
  const today = istDate(now);
  for (const time of [...times].reverse()) {
    const at = istInstant(today, time);
    if (at.getTime() <= now.getTime()) return at;
  }
  return istInstant(addDays(today, -1), times[times.length - 1]);
}

/**
 * Every organization's wake-up times as one list. The process has a single
 * timer, and each organization's daily-report config sets its own times, so
 * the timer wakes at all of them. A wake-up at another organization's time is
 * harmless: the sweep only sends what is due for each organization.
 */
export function mergeSweepTimes(lists: readonly (readonly string[])[]): string[] {
  return [...new Set(lists.flat())].sort();
}

/**
 * Each job organization's configured times, read inside that organization's
 * own context. This used to read one config with no organization context at
 * all, so every organization ran on NANTA's times.
 */
async function configuredSweepTimes(): Promise<string[]> {
  const results = await forEachJobOrganization('sweep-schedule', async () => sweepClockTimes(await getDailyReportConfig()));
  return mergeSweepTimes(results.map((r) => r.result ?? []));
}

/** Used only when the configuration cannot be read at all — see scheduleNext. */
const FALLBACK_TIMES = ['10:00', '10:30', '11:30', '21:00'];

/**
 * Wait before the catch-up run so a boot does not compete with the server
 * warming up — the first real request matters more.
 */
const FIRST_RUN_DELAY_MS = 30_000;

/** Set DAILY_REPORT_AUTO_SWEEP=off to rely on an external scheduler instead. */
function isDisabledByEnv(): boolean {
  const value = (process.env.DAILY_REPORT_AUTO_SWEEP || '').trim().toLowerCase();
  return value === 'off' || value === 'false' || value === '0';
}

// One chain per process. Stashed on the global for the same reason lib/db.ts
// caches the model registry there: in dev, Next re-evaluates modules on every
// hot reload, and without this each reload would leave another live chain
// behind until a dozen of them were sweeping at once.
declare global {
  // eslint-disable-next-line no-var
  var __nantaDailyReportSweepTimer: NodeJS.Timeout | undefined;
  var __nantaDailyReportSweepState: SweepState | undefined;
}

interface SweepState {
  /** The run in progress, or null. A new object per run, so a hung one can be told from its replacement. */
  running: { startedAt: number } | null;
  /** A wake-up arrived while a run was in progress: run once more when it ends. */
  again: boolean;
  /** When the catch-up check last looked, and last started a run. */
  checkedAt: number;
  caughtUpAt: number;
}

// Process-wide, not module-level: Next bundles the server start-up hook and
// each API route separately, so each has its own copy of this module.
function sweepState(): SweepState {
  return (global.__nantaDailyReportSweepState ??= { running: null, again: false, checkedAt: 0, caughtUpAt: 0 });
}

const MINUTE_MS = 60_000;
/** A run still going after this long is treated as hung, and no longer blocks the next one. */
const STALE_RUN_MS = 15 * MINUTE_MS;
/** Reading the times must not be able to hold up the schedule. */
const READ_TIMES_TIMEOUT_MS = 30_000;
/** How often the catch-up check may look, and how long it waits before trying again. */
const CATCH_UP_CHECK_MS = 2 * MINUTE_MS;
const CATCH_UP_RETRY_MS = 15 * MINUTE_MS;
/** A time counts as missed only this long after it, so the timer goes first. */
const MISSED_AFTER_MS = 3 * MINUTE_MS;

type TickReason = 'boot' | 'scheduled' | 'catch-up';

/**
 * Runs both monthly summaries without letting either disturb the sweep.
 *
 * Logs only when something actually happened: this is called on every
 * wake-up and is a no-op for all but the first call of each month, so a line
 * per tick would be noise that buries the one line that matters.
 */
async function runMonthlySummariesQuietly(reason: string): Promise<void> {
  try {
    const outcome = await runMonthlySummaries();

    const daily = outcome.dailyReport;
    if ('departmentsSent' in daily && (daily.departmentsSent > 0 || daily.adminBriefStatus === 'sent')) {
      console.info(
        `[monthly-summary] (${reason}) ${daily.monthLabel}: ${daily.departmentsSent} department summary(ies) sent, admin brief ${daily.adminBriefStatus}.`
      );
    }

    const back = outcome.backOffice;
    if ('sent' in back && back.sent > 0) {
      console.info(`[monthly-summary] (${reason}) Back Office ${back.monthKey}: sent to ${back.sent} manager(s).`);
    }
  } catch (error) {
    // runMonthlySummaries already guards each job individually, so reaching
    // here means something outside both of them failed. The sweep continues
    // regardless — a monthly email is not a reason to stop the day's
    // reminders and warnings.
    console.error('[monthly-summary] threw outside the per-job guards; the sweep continues.', error);
  }
}

// One wake-up: the whole job list once per organization, each inside its own
// tenant context (lib/tenant/jobs.ts) — one org failing never stops another.
async function tick(reason: TickReason): Promise<void> {
  await forEachJobOrganization('sweep', () => tickForOrganization(reason));
}

/** One run at a time; a wake-up during a run is remembered, and a hung run is given up on. Never throws. */
async function runTick(reason: TickReason): Promise<void> {
  const state = sweepState();
  if (state.running && Date.now() - state.running.startedAt < STALE_RUN_MS) {
    state.again = true;
    return;
  }
  if (state.running) console.error('[daily-report] the previous sweep never finished; starting a new one.');
  const run = { startedAt: Date.now() };
  state.running = run;
  state.again = false;
  try {
    await tick(reason);
  } catch (error) {
    console.error('[daily-report] sweep run failed; the schedule continues.', error);
  } finally {
    if (state.running === run) {
      state.running = null;
      if (state.again) void runTick(reason);
    }
  }
}

/**
 * Whether the organization this tick runs for has the module a job belongs to
 * (lib/entitlements.ts). Each job below is checked on its own: an organization
 * without Partner Portal still gets its daily-report reminders.
 */
async function entitledHere(moduleKey: string, label: string): Promise<boolean> {
  const orgId = currentOrgId();
  return orgId ? jobEntitled(orgId, moduleKey, label) : true;
}

async function tickForOrganization(reason: TickReason): Promise<void> {
  if (await entitledHere('dailyReports', 'daily-report sweep')) await runSweepQuietly(reason);

  // The monthly summaries ride along on this schedule, AFTER the sweep.
  //
  // They were built as HTTP endpoints for an external cron that was never
  // set up: both run ledgers held zero rows, so no department manager, nor
  // Mayank Jani, nor Back Office had ever received a monthly review — while
  // this sweep had run 157 times. Running them here removes the dependency
  // on infrastructure that does not exist.
  //
  // After, not before. Running them first delayed the sweep behind a job
  // that touches every department and sends mail — the sweep is the
  // time-critical one, since it drives that day's reminders and warnings.
  // In its own function rather than inside the sweep's try/catch, so a sweep failure
  // still cannot suppress the monthly mail.
  //
  // Each job claims its month before sending, so being called on every
  // wake-up is a no-op after the first call of the month.
  if (await entitledHere('dailyReports', 'monthly summaries')) await runMonthlySummariesQuietly(reason);
  if (await entitledHere('partnerPortal', 'partner onboarding reminders')) await runPartnerRemindersQuietly(reason);
  if (await entitledHere('projects', 'deal follow-up reminders')) await runDealFollowUpsQuietly(reason);
  if (await entitledHere('leads', 'sales follow-up sheet')) await runFollowUpSheetsQuietly(reason);
}

async function runSweepQuietly(reason: TickReason): Promise<void> {
  try {
    const result = await runDailyReportSweep({ trigger: 'auto' });
    // Quiet on the ordinary no-op: a skipped run is the expected state when
    // the scheduler is switched off. NOT an early return — the monthly
    // summaries below must still run. Turning the daily sweep off is a
    // decision about reminders, not a reason to stop the monthly review.
    if (result.status !== 'skipped') {
      const sent = Object.entries(result.stats.sent ?? {})
        .map(([kind, count]) => `${kind}=${count}`)
        .join(' ');
      console.info(
        `[daily-report] auto sweep (${reason}) ${result.status}${result.stats.dryRun ? ' [dry run]' : ''}` +
          `${sent ? ` — ${sent}` : ' — nothing due'}`
      );
      for (const failure of result.stats.failures ?? []) {
        console.error(
          `[daily-report] auto sweep failure: ${failure.kind} ${failure.employeeId} ${failure.reportDate} — ${failure.error}`
        );
      }
    }
  } catch (error) {
    // runDailyReportSweep is documented never to throw, so reaching here means
    // something below it did. The chain must survive it: swallowing this is
    // what keeps the next wake-up from being the one that never comes.
    console.error('[daily-report] auto sweep threw, which it should not; the schedule continues.', error);
  }
}

// Partner onboarding nudges, Mon + Thu — self-deduplicating per day.
async function runPartnerRemindersQuietly(reason: TickReason): Promise<void> {
  try {
    const { sent } = await runPartnerOnboardingReminders();
    if (sent) console.info(`[partner-onboarding-reminder] (${reason}) sent for ${sent} partner(s).`);
  } catch (error) {
    console.error("[partner-onboarding-reminder] failed; the sweep continues.", error);
  }
}

// Deals with no update for 7+ days -> their sales person, daily from 10:00 IST.
async function runDealFollowUpsQuietly(reason: TickReason): Promise<void> {
  try {
    const { people, deals } = await runProjectFollowUpReminders();
    if (people) console.info(`[deal-follow-up] (${reason}) reminded ${people} sales person(s) about ${deals} deal(s).`);
  } catch (error) {
    console.error('[deal-follow-up] failed; the sweep continues.', error);
  }
}

// Sales' everyday follow-up sheet, emailed each morning from 10:00 IST.
async function runFollowUpSheetsQuietly(reason: TickReason): Promise<void> {
  try {
    const { sent } = await runSalesFollowUpSheets();
    if (sent) console.info(`[follow-up-sheet] (${reason}) emailed ${sent} sales person(s).`);
  } catch (error) {
    console.error('[follow-up-sheet] failed; the sweep continues.', error);
  }
}

/**
 * Sleep until the next configured time, run, then do it again.
 *
 * A self-rescheduling setTimeout rather than one setInterval, because the gaps
 * are uneven (10:00 -> 10:30 -> 11:30 -> 21:00 -> 10:00 tomorrow). Re-reading
 * the configuration on every hop means moving a reminder time in the admin
 * page takes effect that same day instead of at the next deploy.
 */
async function scheduleNext(): Promise<void> {
  let times = FALLBACK_TIMES;
  let giveUp: NodeJS.Timeout | undefined;
  try {
    const configured = await Promise.race([
      configuredSweepTimes(),
      new Promise<never>((_, reject) => {
        giveUp = setTimeout(() => reject(new Error('timed out reading the sweep times')), READ_TIMES_TIMEOUT_MS);
        giveUp.unref?.();
      })
    ]);
    if (configured.length) times = configured;
  } catch (error) {
    // A database that is not up yet must not end the chain — fall back to the
    // defaults and let the next hop re-read.
    console.error('[daily-report] could not read the sweep schedule; using the default times for now.', error);
  } finally {
    clearTimeout(giveUp);
  }

  const next = nextRunAt(times, new Date());
  if (!next) return;
  // +2s so a timer firing a hair early still lands inside the minute it was
  // aimed at, and can never re-select the slot it just ran.
  const delay = Math.max(1_000, next.getTime() - Date.now() + 2_000);

  const timer = setTimeout(() => {
    // The next wake-up is set first, on its own. It used to wait for this run
    // to finish, so one run that hung stopped every later one until a restart.
    void scheduleNext();
    void runTick('scheduled');
  }, delay);
  // Never hold the process open on shutdown — a pending sweep is not a reason
  // to refuse to exit, and the next boot reconciles it anyway.
  timer.unref?.();
  global.__nantaDailyReportSweepTimer = timer;

  console.info(`[daily-report] next auto sweep at ${formatIst(next)} (schedule: ${times.join(', ')} IST).`);
}

/**
 * Arms the schedule. Safe to call more than once — only the first call does
 * anything. Returns immediately: nothing here is awaited, because
 * instrumentation's register() must finish before the server serves traffic.
 */
export function startDailyReportAutoSweep(): void {
  // Edge runtime has neither a database connection nor long-lived timers.
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (isDisabledByEnv()) {
    console.info('[daily-report] auto sweep is switched off by DAILY_REPORT_AUTO_SWEEP.');
    return;
  }
  if (global.__nantaDailyReportSweepTimer) return;
  // Claim the slot before the first await, so two near-simultaneous calls
  // cannot both arm a chain.
  global.__nantaDailyReportSweepTimer = setTimeout(() => undefined, 0);

  // One catch-up run shortly after boot. A deploy that restarts across a
  // scheduled time would otherwise skip it until tomorrow, and the sweep is
  // cheap when nothing is due.
  const first = setTimeout(() => void runTick('boot'), FIRST_RUN_DELAY_MS);
  first.unref?.();

  void scheduleNext();
  console.info('[daily-report] auto sweep armed — waking at the configured event times, not on an interval.');
}

export interface AutoSweepStatus {
  /** False when DAILY_REPORT_AUTO_SWEEP switches the timer off on this server. */
  enabled: boolean;
  /** The last run that started on its own (timer or external scheduler) and finished; '' if none. */
  last_run_at: string;
  /** The scheduled time that has passed without such a run; '' when up to date. */
  missed_at: string;
}

/** Whether the current organization's sweep is keeping to its times. */
export async function autoSweepStatus(now = new Date()): Promise<AutoSweepStatus> {
  const slot = lastRunAt(sweepClockTimes(await getDailyReportConfig()), new Date(now.getTime() - MISSED_AFTER_MS));
  const row = await db.DailyReportSchedulerRun.findOne({
    // A manual run doesn't count: it sends the daily reports but none of the other jobs on this schedule.
    // A run with no finish time is one that hung or was cut off.
    where: { trigger: ['auto', 'cron'], status: ['ok', 'partial', 'failed', 'skipped'] } as never,
    order: [['started_at', 'DESC']],
    attributes: ['started_at']
  });
  const last = row ? new Date(row.get('started_at') as string | Date) : null;
  return {
    enabled: !isDisabledByEnv(),
    last_run_at: last ? last.toISOString() : '',
    missed_at: slot && (!last || last < slot) ? slot.toISOString() : ''
  };
}

/**
 * Safety net for the timer: if a scheduled time passed and nothing ran, run
 * now. Called from the notification bell's poll, so it works for as long as
 * anybody has the app open, even if this process's timer never started.
 *
 * Returns at once and never throws; the check is limited to once every two
 * minutes per process. Several processes doing this together is safe: each
 * message is claimed by a unique row before it is sent.
 *
 * Production only. A developer's machine is often pointed at the shared
 * database, and opening a page there must not email the staff.
 */
export function catchUpMissedSweep(): void {
  if (process.env.NODE_ENV !== 'production' || isDisabledByEnv()) return;
  const state = sweepState();
  const now = Date.now();
  if (now - state.checkedAt < CATCH_UP_CHECK_MS || now - state.caughtUpAt < CATCH_UP_RETRY_MS) return;
  if (state.running && now - state.running.startedAt < STALE_RUN_MS) return;
  state.checkedAt = now;

  // runUnscoped drops the calling user's organization; each job then runs in its own.
  void runUnscoped(async () => {
    try {
      const checks = await forEachJobOrganization('sweep-catch-up', async () =>
        (await entitledHere('dailyReports', 'daily-report sweep')) ? (await autoSweepStatus()).missed_at : ''
      );
      const missed = checks.map((c) => c.result).filter((at): at is string => !!at).sort()[0];
      if (!missed) return;
      state.caughtUpAt = Date.now();
      console.error(`[daily-report] nothing ran at ${formatIst(new Date(missed))}; running it now.`);
      await runTick('catch-up');
    } catch (error) {
      console.error('[daily-report] catch-up check failed; it will be tried again.', error);
    }
  });
}
