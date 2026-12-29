import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The in-process sweep schedule. It wakes at the module's own event times
// rather than on an interval, so the two things worth pinning are WHICH times
// it picks and that the chain can never die — a schedule that stops silently
// is the failure nobody notices until a month of reminders never went out.

const runSweep = vi.fn();
const readConfig = vi.fn();
vi.mock('../../lib/dailyReportScheduler', () => ({ runDailyReportSweep: (...a: unknown[]) => runSweep(...a) }));
vi.mock('../../lib/dailyReportConfigStore', () => ({ getDailyReportConfig: () => readConfig() }));
// These tests are about the scheduling chain, not the monthly review. The
// real job reaches the database and sends mail, so it is stubbed — without
// this the tick awaits it before the assertions can see the sweep run.
// The sweep runs its job list once per ORGANIZATION (lib/tenant/jobs.ts).
// Left unmocked, forEachJobOrganization first asks the database which
// organizations are active — and in the default 'observe' scoping mode that
// is a real sequelize.query. Under fake timers that promise never settles,
// so advanceTimersByTimeAsync returned before the tick ever reached the
// mocked sweep and every assertion below saw zero calls. Stubbed for the
// same reason the scheduler and config store are: these tests are about the
// scheduling chain, not about tenancy.
vi.mock('../../lib/tenant/jobs', () => ({
  forEachJobOrganization: async (_label: string, job: () => Promise<unknown>) => [{ orgId: 'test-org', result: await job() }],
  listJobOrganizationIds: async () => ['test-org'],
  cronResponseBody: (results: unknown[]) => results
}));
// Module entitlements (lib/entitlements.ts) read the Module Master from the
// database; these tests are about the schedule, so every job is entitled.
vi.mock('../../lib/entitlements', () => ({ jobEntitled: async () => true }));
vi.mock('../../lib/monthlySummaryJobs', () => ({
  runMonthlySummaries: vi.fn(async () => ({ dailyReport: { error: 'stubbed' }, backOffice: { error: 'stubbed' } }))
}));

const lastRun = vi.fn();
vi.mock('../../lib/db', () => ({ sequelize: {}, isUuid: () => true, db: { DailyReportSchedulerRun: { findOne: (...a: unknown[]) => lastRun(...a) } } }));

import { autoSweepStatus, catchUpMissedSweep, lastRunAt, mergeSweepTimes, nextRunAt, startDailyReportAutoSweep, sweepClockTimes } from '../../lib/dailyReportAutoSweep';

const CONFIG = {
  final_reminder_time: '10:00',
  sales_auto_submit_time: '10:30',
  deadline_time: '11:30',
  evening_reminder_time: '21:00'
};

const OK = { status: 'ok', stats: { sent: {}, dryRun: false, failures: [] } };

beforeEach(() => {
  vi.useFakeTimers();
  runSweep.mockReset();
  runSweep.mockResolvedValue(OK);
  readConfig.mockReset();
  readConfig.mockResolvedValue(CONFIG);
  const existing = global.__nantaDailyReportSweepTimer;
  if (existing) clearTimeout(existing);
  global.__nantaDailyReportSweepTimer = undefined;
  global.__nantaDailyReportSweepState = undefined;
  lastRun.mockReset();
  process.env.NEXT_RUNTIME = 'nodejs';
  delete process.env.DAILY_REPORT_AUTO_SWEEP;
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  const existing = global.__nantaDailyReportSweepTimer;
  if (existing) clearTimeout(existing);
  global.__nantaDailyReportSweepTimer = undefined;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('which times the sweep wakes at', () => {
  it('takes all four event times from configuration, in order', () => {
    // 10:00 and 21:00 are the two that were asked for. 10:30 and 11:30 are
    // here because the sweep sends what is DUE when it runs — without them a
    // warning (11:30) and a sales auto-submit (10:30) would both wait until
    // 21:00.
    expect(sweepClockTimes(CONFIG)).toEqual(['10:00', '10:30', '11:30', '21:00']);
  });

  it('collapses two settings that fall on the same minute into one wake-up', () => {
    expect(sweepClockTimes({ ...CONFIG, sales_auto_submit_time: '10:00' })).toEqual(['10:00', '11:30', '21:00']);
  });

  it('follows the configuration when an admin moves a time', () => {
    expect(sweepClockTimes({ ...CONFIG, evening_reminder_time: '19:45' })).toEqual(['10:00', '10:30', '11:30', '19:45']);
  });

  it('ignores anything that is not a clock time', () => {
    expect(sweepClockTimes({ final_reminder_time: 'soon', deadline_time: '', evening_reminder_time: '21:00' })).toEqual(['21:00']);
    expect(sweepClockTimes({})).toEqual([]);
  });
});

describe('when the next wake-up falls', () => {
  // 2026-10-26T03:30:00Z is 09:00 IST.
  const at = (iso: string) => new Date(iso);

  it('picks the next time still to come today', () => {
    expect(nextRunAt(['10:00', '10:30', '11:30', '21:00'], at('2026-10-26T03:30:00Z'))!.toISOString())
      .toBe('2026-10-26T04:30:00.000Z'); // 10:00 IST
    // 04:45Z is 10:15 IST, so the next is 10:30.
    expect(nextRunAt(['10:00', '10:30', '11:30', '21:00'], at('2026-10-26T04:45:00Z'))!.toISOString())
      .toBe('2026-10-26T05:00:00.000Z'); // 10:30 IST
    // 05:15Z is 10:45 IST — past 10:30, so the next is 11:30.
    expect(nextRunAt(['10:00', '10:30', '11:30', '21:00'], at('2026-10-26T05:15:00Z'))!.toISOString())
      .toBe('2026-10-26T06:00:00.000Z'); // 11:30 IST
  });

  it('rolls to tomorrow once the day is done', () => {
    // 22:00 IST — past 21:00, so the next is 10:00 tomorrow.
    expect(nextRunAt(['10:00', '21:00'], at('2026-10-26T16:30:00Z'))!.toISOString())
      .toBe('2026-10-27T04:30:00.000Z');
  });

  it('is strictly after now, so a run at exactly 10:00 does not re-pick 10:00', () => {
    // Landing precisely on the minute must advance, or the chain spins.
    const exactly10 = at('2026-10-26T04:30:00Z');
    expect(nextRunAt(['10:00', '10:30'], exactly10)!.toISOString()).toBe('2026-10-26T05:00:00.000Z');
  });

  it('reads the day in IST, not UTC', () => {
    // 2026-10-26T19:30:00Z is already 01:00 IST on the 27th, so the next
    // 10:00 is the 27th's, not the 26th's.
    expect(nextRunAt(['10:00'], at('2026-10-26T19:30:00Z'))!.toISOString()).toBe('2026-10-27T04:30:00.000Z');
  });

  it('has nothing to schedule when there are no times', () => {
    expect(nextRunAt([], new Date())).toBeNull();
  });
});

describe('arming the schedule', () => {
  it('runs once shortly after boot, so a restart reconciles what it missed', async () => {
    startDailyReportAutoSweep();
    expect(runSweep).not.toHaveBeenCalled(); // never synchronously, during register()
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runSweep).toHaveBeenCalledTimes(1);
    expect(runSweep).toHaveBeenCalledWith({ trigger: 'auto' });
  });

  // In dev, Next re-evaluates modules on every hot reload. Without the latch
  // each reload left another live chain behind.
  it('arms exactly one chain however many times it is called', async () => {
    startDailyReportAutoSweep();
    startDailyReportAutoSweep();
    startDailyReportAutoSweep();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runSweep).toHaveBeenCalledTimes(1);
  });

  it('can be switched off for a deployment that uses a real scheduler', async () => {
    for (const value of ['off', 'false', '0', 'OFF']) {
      global.__nantaDailyReportSweepTimer = undefined;
      runSweep.mockClear();
      process.env.DAILY_REPORT_AUTO_SWEEP = value;
      startDailyReportAutoSweep();
      await vi.advanceTimersByTimeAsync(24 * 3600_000);
      expect(runSweep).not.toHaveBeenCalled();
    }
  });

  it('does nothing on a runtime that has no database or timers', async () => {
    process.env.NEXT_RUNTIME = 'edge';
    startDailyReportAutoSweep();
    await vi.advanceTimersByTimeAsync(24 * 3600_000);
    expect(runSweep).not.toHaveBeenCalled();
  });

  it('keeps the chain alive when a run throws', async () => {
    runSweep.mockRejectedValueOnce(new Error('connection dropped'));
    startDailyReportAutoSweep();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runSweep).toHaveBeenCalledTimes(1);
    // A full day later the chain must still be ticking, not dead.
    await vi.advanceTimersByTimeAsync(24 * 3600_000);
    expect(runSweep.mock.calls.length).toBeGreaterThan(1);
  });

  it('keeps the chain alive when the configuration cannot be read', async () => {
    readConfig.mockRejectedValue(new Error('database is still starting'));
    startDailyReportAutoSweep();
    await vi.advanceTimersByTimeAsync(24 * 3600_000);
    // Fell back to the default times rather than giving up.
    expect(runSweep.mock.calls.length).toBeGreaterThan(0);
  });

  it('does not hold the process open at shutdown', async () => {
    startDailyReportAutoSweep();
    await vi.advanceTimersByTimeAsync(0);
    const timer = global.__nantaDailyReportSweepTimer as unknown as { hasRef?: () => boolean };
    expect(timer.hasRef?.()).toBe(false);
  });
});

describe('mergeSweepTimes — one timer, every organization\'s schedule', () => {
  it('wakes at each organization\'s own times, once per minute, in order', () => {
    expect(mergeSweepTimes([['10:00', '21:00'], ['09:30', '10:00'], []])).toEqual(['09:30', '10:00', '21:00']);
  });

  it('is empty when no organization has a schedule (the caller then uses its fallback)', () => {
    expect(mergeSweepTimes([])).toEqual([]);
  });
});

describe('a run that hangs', () => {
  // The next wake-up used to be set only after a run finished, so one hung
  // run silently ended reminders and warnings until the server restarted.
  it('does not stop later runs', async () => {
    vi.setSystemTime(new Date('2026-12-24T03:30:00Z')); // 09:00 IST
    runSweep.mockImplementationOnce(() => new Promise(() => {}));
    startDailyReportAutoSweep();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runSweep).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(24 * 3600_000);
    expect(runSweep.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it('does not run two at once, but does not lose a time that came round meanwhile', async () => {
    vi.setSystemTime(new Date('2026-12-24T04:29:20Z')); // 09:59:20 IST; boot run at 09:59:50
    let finish: (v: unknown) => void = () => {};
    runSweep.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    startDailyReportAutoSweep();
    await vi.advanceTimersByTimeAsync(60_000); // past 10:00
    expect(runSweep).toHaveBeenCalledTimes(1);
    finish(OK);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(runSweep).toHaveBeenCalledTimes(2);
  });

  it('still sets the next time when the configuration read hangs', async () => {
    readConfig.mockImplementation(() => new Promise(() => {}));
    startDailyReportAutoSweep();
    await vi.advanceTimersByTimeAsync(24 * 3600_000 + 60_000);
    expect(runSweep.mock.calls.length).toBeGreaterThan(2);
  });
});

describe('noticing a missed time', () => {
  const NOON = new Date('2026-12-29T06:30:00Z'); // 12:00 IST, after the 11:30 deadline
  const ran = (iso: string) => ({ get: () => new Date(iso) });

  it('finds the last time that has passed, going back a day when needed', () => {
    expect(lastRunAt(['10:00', '11:30', '21:00'], NOON)!.toISOString()).toBe('2026-12-29T06:00:00.000Z');
    expect(lastRunAt(['10:00', '21:00'], new Date('2026-12-29T03:30:00Z'))!.toISOString()).toBe('2026-12-28T15:30:00.000Z');
    expect(lastRunAt([], NOON)).toBeNull();
  });

  it('reports the missed time, and nothing when up to date', async () => {
    lastRun.mockResolvedValue(ran('2026-12-28T11:43:00Z'));
    expect(await autoSweepStatus(NOON)).toEqual({ enabled: true, last_run_at: '2026-12-28T11:43:00.000Z', missed_at: '2026-12-29T06:00:00.000Z' });
    lastRun.mockResolvedValue(ran('2026-12-29T06:00:02Z'));
    expect((await autoSweepStatus(NOON)).missed_at).toBe('');
  });

  it('runs what was missed, once, on a production server', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.setSystemTime(NOON);
    lastRun.mockResolvedValue(null);
    catchUpMissedSweep();
    catchUpMissedSweep();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    catchUpMissedSweep(); // still within the retry wait
    await vi.advanceTimersByTimeAsync(1_000);
    expect(runSweep).toHaveBeenCalledTimes(1);
  });

  it('does nothing when up to date, switched off, or on a developer machine', async () => {
    vi.setSystemTime(NOON);
    lastRun.mockResolvedValue(null);
    catchUpMissedSweep(); // NODE_ENV is not production
    vi.stubEnv('NODE_ENV', 'production');
    process.env.DAILY_REPORT_AUTO_SWEEP = 'off';
    catchUpMissedSweep();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(lastRun).not.toHaveBeenCalled();
    delete process.env.DAILY_REPORT_AUTO_SWEEP;
    lastRun.mockResolvedValue(ran('2026-12-29T06:00:02Z'));
    catchUpMissedSweep();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(lastRun).toHaveBeenCalledTimes(1);
    expect(runSweep).not.toHaveBeenCalled();
  });
});
