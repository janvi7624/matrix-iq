// Every date, deadline, reminder and month boundary in the Daily Report
// module is Asia/Kolkata, and this file is the only place that knows it.
//
// Implemented as fixed-offset arithmetic rather than Intl/`toLocaleString`
// round-trips or a date library (none is in package.json, and adding one for
// this is not worth the dependency). India has been UTC+5:30 with no DST
// since 1945 — the offset genuinely is a constant, which is exactly why the
// cheap approach is also the correct one here. Everything a caller passes
// around is either a plain 'YYYY-MM-DD' IST calendar date or a real `Date`
// instant; there is deliberately no "local date" concept in between, since
// that is where timezone bugs live.
//
// Pure — no imports, no DB, no env. lib/dailyReportConfigStore.ts supplies
// the policy (which days are working days, what time the deadline is); this
// file only does the arithmetic.

export const IST_TIMEZONE = 'Asia/Kolkata';
export const IST_OFFSET_MINUTES = 330; // UTC+5:30

const MS_PER_DAY = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** True for a syntactically valid, real calendar date in 'YYYY-MM-DD' form. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_RE.exec(value);
  if (!match) return false;
  // Rejects 2026-02-30 and friends — Date.UTC happily rolls those over.
  const [, y, m, d] = match;
  const utc = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return utc.getUTCFullYear() === Number(y) && utc.getUTCMonth() === Number(m) - 1 && utc.getUTCDate() === Number(d);
}

/** True for a 24-hour 'HH:MM' clock time. */
export function isClockTime(value: unknown): value is string {
  return typeof value === 'string' && TIME_RE.test(value);
}

/** The IST calendar date an instant falls on. */
export function istDate(instant: Date): string {
  const shifted = new Date(instant.getTime() + IST_OFFSET_MINUTES * 60_000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

/** The IST wall-clock time ('HH:MM') an instant falls on. */
export function istClock(instant: Date): string {
  const shifted = new Date(instant.getTime() + IST_OFFSET_MINUTES * 60_000);
  return `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
}

/**
 * The instant at which a given IST wall-clock time on a given IST date
 * occurs. `at('2026-10-17', '11:00')` is 05:30Z on the 17th.
 */
export function istInstant(date: string, clock: string): Date {
  const match = DATE_RE.exec(date);
  const time = TIME_RE.exec(clock);
  if (!match || !time) throw new Error(`Invalid IST date/time: ${date} ${clock}`);
  const utcMidnight = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const minutes = Number(time[1]) * 60 + Number(time[2]);
  return new Date(utcMidnight + (minutes - IST_OFFSET_MINUTES) * 60_000);
}

/** 0 = Sunday … 6 = Saturday, for an IST calendar date. */
export function dayOfWeek(date: string): number {
  const match = DATE_RE.exec(date);
  if (!match) throw new Error(`Invalid IST date: ${date}`);
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
}

/** Calendar-date arithmetic in IST. `days` may be negative. */
export function addDays(date: string, days: number): string {
  const match = DATE_RE.exec(date);
  if (!match) throw new Error(`Invalid IST date: ${date}`);
  const shifted = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) + days * MS_PER_DAY);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

/** 'YYYY-MM' — the calendar month a reporting date belongs to, which is the
 *  grain warnings and HR escalations are counted and capped on. */
export function monthKey(date: string): string {
  return date.slice(0, 7);
}

/** Inclusive count of calendar days from `from` to `to` (negative if reversed). */
export function daysBetween(from: string, to: string): number {
  const a = istInstant(from, '00:00').getTime();
  const b = istInstant(to, '00:00').getTime();
  return Math.round((b - a) / MS_PER_DAY);
}

// The subset of Daily Report config this file needs. Declared structurally
// rather than imported from the config store so this module stays free of
// any DB-touching import and remains trivially unit-testable.
/**
 * "The nth <weekday> of the month is off" — e.g. { nth: 3, weekday: 6 } is
 * the third Saturday.
 *
 * A recurring RULE rather than dates in the holiday list, because the
 * alternative is generating twelve dates a year forever and the policy
 * silently lapsing the first January nobody remembers to top it up.
 */
export interface NthWeekdayRule {
  /** 1–5. A 5th occurrence simply does not match in months that lack one. */
  nth: number;
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
}

export interface WorkingDayPolicy {
  /** Day-of-week numbers that are working days. Default Mon–Sat = [1,2,3,4,5,6]. */
  workingDays: number[];
  /** 'YYYY-MM-DD' public holidays. Only consulted when observeHolidays is true. */
  holidays: string[];
  /**
   * Recurring days off, e.g. the third Saturday of every month. Optional so
   * every existing caller keeps compiling; absent means no such rule.
   *
   * NOT gated behind observeHolidays: that flag exists because the public
   * holiday calendar had not been curated yet, whereas these rules are only
   * ever present because somebody deliberately configured them.
   */
  offNthWeekdays?: NthWeekdayRule[];
  /**
   * 'YYYY-MM-DD'. The day tracking began: no date before it is ever an
   * obligation, so nothing earlier can be missing, warned about, reminded
   * about, or shown in a history strip. See TRACKING_START_DATE below.
   *
   * Optional, and absent means no floor — which keeps this module's date
   * arithmetic testable on historical dates, and leaves every caller that
   * builds a policy by hand behaving exactly as before.
   */
  trackingStartDate?: string;
  /**
   * False (the default) means "public holidays are treated as working days",
   * which is the documented interim policy until a real holiday calendar is
   * maintained — the list above is then inert rather than silently applied.
   */
  observeHolidays: boolean;
}

/**
 * Which occurrence of its own weekday this date is within its month — the 3
 * in "third Saturday".
 *
 * Pure day-of-month arithmetic: days 1–7 are the 1st occurrence, 8–14 the
 * 2nd, and so on. That is exactly what "third Saturday" means in ordinary
 * use, and it needs no calendar walk.
 */
export function nthWeekdayOfMonth(date: string): number {
  const match = DATE_RE.exec(date);
  if (!match) throw new Error(`Invalid IST date: ${date}`);
  return Math.floor((Number(match[3]) - 1) / 7) + 1;
}

export function matchesNthWeekdayRule(date: string, rules: NthWeekdayRule[] | undefined): boolean {
  if (!rules?.length) return false;
  const weekday = dayOfWeek(date);
  const nth = nthWeekdayOfMonth(date);
  return rules.some((rule) => rule.weekday === weekday && rule.nth === nth);
}

export function isWorkingDay(date: string, policy: WorkingDayPolicy): boolean {
  if (!policy.workingDays.includes(dayOfWeek(date))) return false;
  if (policy.observeHolidays && policy.holidays.includes(date)) return false;
  // Everything downstream — deadlines, the Saturday→Monday rule, the
  // reminder schedule, the arrows on the employee page, the sweep window,
  // analytics' expected count — is built on isWorkingDay, so adding the rule
  // in this one place makes a third Saturday behave exactly like a Sunday
  // everywhere, with no second implementation to keep in step.
  if (matchesNthWeekdayRule(date, policy.offNthWeekdays)) return false;
  return true;
}

// Bounded so a misconfiguration (e.g. workingDays: []) can never spin
// forever inside a scheduler tick — it surfaces as a thrown, logged error
// instead of a hung job.
const MAX_WORKING_DAY_SEARCH = 60;

export function nextWorkingDay(date: string, policy: WorkingDayPolicy): string {
  for (let i = 1; i <= MAX_WORKING_DAY_SEARCH; i++) {
    const candidate = addDays(date, i);
    if (isWorkingDay(candidate, policy)) return candidate;
  }
  throw new Error(`No working day found within ${MAX_WORKING_DAY_SEARCH} days of ${date} — check the working-day configuration.`);
}

export function previousWorkingDay(date: string, policy: WorkingDayPolicy): string {
  for (let i = 1; i <= MAX_WORKING_DAY_SEARCH; i++) {
    const candidate = addDays(date, -i);
    if (isWorkingDay(candidate, policy)) return candidate;
  }
  throw new Error(`No working day found within ${MAX_WORKING_DAY_SEARCH} days before ${date} — check the working-day configuration.`);
}

/**
 * The day Daily Report tracking actually began, and the default for
 * `WorkingDayPolicy.trackingStartDate`.
 *
 * The module spent October being rehearsed with dry_run on, which claimed
 * every notification slot without sending anything (see
 * lib/dailyReportNotify.ts's note on claimed events), so those dates were
 * never really tracked: nobody was reminded and no warning was recorded.
 * Counting them would show the whole company as weeks behind on reports they
 * were never asked for, which is worse than not counting them at all.
 *
 * It is supplied by getDeadlinePolicy (lib/dailyReportConfigStore.ts) — the
 * one place the module builds a policy — rather than being hard-coded into
 * the arithmetic below, which stays pure date handling that can be tested on
 * any dates at all.
 */
export const TRACKING_START_DATE = '2026-10-24';

/**
 * 'HH:MM' IST. Before this time, TODAY's unfiled report reads as "not due
 * yet" rather than "missing".
 *
 * Calling somebody missing at 09:00 for a day they still have the whole of
 * is wrong twice over: it is not true yet, and a dashboard showing the entire
 * team as missing every morning is one nobody reads by the afternoon. Only
 * the LABEL waits — the obligation, the reminders at
 * evening_reminder_time/final_reminder_time and the warning at deadline_time
 * are all unchanged, and any earlier day is missing from the moment it closes.
 */
export const MISSING_VISIBLE_AFTER = '19:00';

/**
 * Whether an unfiled report for `reportDate` should be shown as missing yet.
 *
 * True for every past date. For today it turns true at MISSING_VISIBLE_AFTER.
 * A future date is never missing.
 */
export function missingIsVisibleYet(reportDate: string, now: Date): boolean {
  const today = istDate(now);
  if (reportDate < today) return true;
  if (reportDate > today) return false;
  return istClock(now) >= MISSING_VISIBLE_AFTER;
}

/**
 * Every working day in [from, to], inclusive — never earlier than the
 * policy's trackingStartDate, however far back `from` reaches.
 *
 * A range entirely before that date returns [], which every caller already
 * reads as "nothing was expected" rather than "everything is missing": the
 * period summary reports a null compliance percentage for it and sorts it
 * last, instead of 0%.
 */
export function workingDaysBetween(from: string, to: string, policy: WorkingDayPolicy): string[] {
  const days: string[] = [];
  const floor = policy.trackingStartDate;
  const start = floor && from < floor ? floor : from;
  for (let d = start; d <= to; d = addDays(d, 1)) {
    if (isWorkingDay(d, policy)) days.push(d);
  }
  return days;
}

export interface DeadlinePolicy extends WorkingDayPolicy {
  /** 'HH:MM' IST — when a report becomes late. Default '11:00'. */
  deadlineTime: string;
  /** 'HH:MM' IST on the reporting date itself. Default '21:00'. */
  eveningReminderTime: string;
  /** 'HH:MM' IST on the deadline day. Default '10:00'. */
  finalReminderTime: string;
}

export interface ReportSchedule {
  reportDate: string;
  /** The working day the deadline falls on — Saturday's is Monday. */
  deadlineDate: string;
  deadlineAt: Date;
  /**
   * First nudge, on the reporting date itself — BEFORE the deadline, which
   * falls on the next working day. null when evening_reminder_time is blank,
   * which turns that nudge off; the same "a blank clock time means off"
   * convention sales_auto_submit_time and draft_auto_submit_time already use.
   */
  eveningReminderAt: Date | null;
  /** Final nudge on the deadline day. null when final_reminder_time is blank. */
  finalReminderAt: Date | null;
}

/**
 * The single authoritative deadline computation. The scheduler, the
 * on-time/late decision at submit, the employee page's countdown and the
 * analytics compliance numbers all read it from here, so none of them can
 * quietly disagree about when a report was due.
 */
export function scheduleFor(reportDate: string, policy: DeadlinePolicy): ReportSchedule {
  const deadlineDate = nextWorkingDay(reportDate, policy);
  return {
    reportDate,
    deadlineDate,
    deadlineAt: istInstant(deadlineDate, policy.deadlineTime),
    eveningReminderAt: policy.eveningReminderTime ? istInstant(reportDate, policy.eveningReminderTime) : null,
    finalReminderAt: policy.finalReminderTime ? istInstant(deadlineDate, policy.finalReminderTime) : null
  };
}

/** Whether a submission at `submittedAt` counts as late for `reportDate`. */
export function isLateSubmission(reportDate: string, submittedAt: Date, policy: DeadlinePolicy): boolean {
  return submittedAt.getTime() > scheduleFor(reportDate, policy).deadlineAt.getTime();
}

/**
 * The previous and next working day a reader may navigate to from
 * `reportDate`, given that `today` is as far forward as anything can go.
 *
 * `prev` is always a real date — history can be walked back indefinitely.
 * `next` is '' once the next working day has not happened yet, which is what
 * stops a forward arrow from walking into the future. Both skip Sundays and
 * holidays via the same policy the deadline engine uses, so navigation can
 * never land on a day no report was ever expected for.
 *
 * Pure and separate from the page that uses it specifically so the
 * future-cap rule is unit-testable — it was previously an inline expression
 * in a DB-bound function, where the one case that actually mattered (being
 * on the most recent working day) could not be covered.
 */
export function navigableWorkingDays(reportDate: string, today: string, policy: WorkingDayPolicy): { prev: string; next: string } {
  const candidate = nextWorkingDay(reportDate, policy);
  // Stepping back stops at the policy's trackingStartDate. Without this the
  // arrows would walk into dates where workingDaysBetween now reports nothing
  // expected, so the page would show a day with no obligation and no history
  // behind it. '' is the sentinel the UI already understands — DailyReportView
  // disables the button and says "No earlier day in your history".
  const earlier = previousWorkingDay(reportDate, policy);
  const floor = policy.trackingStartDate;
  return {
    prev: floor && earlier < floor ? '' : earlier,
    next: candidate <= today ? candidate : ''
  };
}

/**
 * Human-readable IST stamp for emails and audit remarks — deliberately
 * formatted here rather than with toLocaleString(…, { timeZone }), so a
 * server with an odd ICU build can't produce a different string than the one
 * the rest of the module computed from.
 */
export function formatIst(instant: Date): string {
  return `${istDate(instant)} ${istClock(instant)} IST`;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * A stored 'YYYY-MM-DD' as a human reads it: "02 Nov 2026".
 *
 * Built here rather than with toLocaleDateString('en-IN', …) for two
 * reasons, and the second is why this function exists at all:
 *
 *   1. The same reason formatIst is hand-built — an odd ICU build must not
 *      render a different date than the one this module computed.
 *   2. ICU punctuates. en-IN renders a date-and-time as "02 Nov, 6:58 pm"
 *      and a weekday-and-date as "Mon, 2 Nov", and that comma read as a
 *      mistake to the people reviewing reports all day — reasonably, since
 *      the same screens also dropped the year, so "02 Nov," looked like a
 *      truncation. A fixed format has no opinion to drift.
 *
 * Returns the input unchanged if it is not an ISO date, so a half-typed or
 * unexpected value shows as itself instead of "Invalid Date" or ''.
 */
export function formatIstDate(date: string): string {
  const match = DATE_RE.exec(date ?? '');
  if (!match) return date ?? '';
  const month = MONTH_SHORT[Number(match[2]) - 1];
  if (!month) return date;
  return `${match[3]} ${month} ${match[1]}`;
}

/** 'HH:MM' (24h) as a human reads it: "6:58 pm". Midnight is 12:00 am. */
export function formatIstClock(clock: string): string {
  const match = TIME_RE.exec(clock ?? '');
  if (!match) return clock ?? '';
  const hours = Number(match[1]);
  const suffix = hours < 12 ? 'am' : 'pm';
  const shown = hours % 12 === 0 ? 12 : hours % 12;
  return `${shown}:${match[2]} ${suffix}`;
}

/**
 * An instant in IST, date and time: "02 Nov 2026 · 6:58 pm".
 *
 * The year is always present — a "Submitted" stamp without one is unreadable
 * on a report from last December — and the separator is the middle dot this
 * app already uses to join a line of facts, not the comma ICU would insert.
 */
export function formatIstDateTime(instant: Date): string {
  return `${formatIstDate(istDate(instant))} · ${formatIstClock(istClock(instant))}`;
}

/** "Mon 2 Nov" — the compact column heading the month sheet needs. */
export function formatIstDayShort(date: string): string {
  const match = DATE_RE.exec(date ?? '');
  if (!match) return date ?? '';
  const month = MONTH_SHORT[Number(match[2]) - 1];
  if (!month) return date;
  return `${WEEKDAY_SHORT[dayOfWeek(date)]} ${Number(match[3])} ${month}`;
}

/** "Mon" / "Tue" — the weekday of a stored IST date. */
export function formatIstWeekday(date: string): string {
  return DATE_RE.test(date ?? '') ? WEEKDAY_SHORT[dayOfWeek(date)] : '';
}

/** First calendar day of the month a date falls in, as 'YYYY-MM-DD'. */
export function monthStart(date: string): string {
  return `${monthKey(date)}-01`;
}

/**
 * Last calendar day of that month, as 'YYYY-MM-DD'.
 *
 * Day 0 of the FOLLOWING month is the last day of this one, which gets leap
 * years right without a table of month lengths. Built in UTC deliberately:
 * these are plain calendar strings, never instants, so a local timezone
 * would be the only thing that could shift the answer by a day.
 */
export function monthEnd(date: string): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/** "Nov 2026" — the month a stored IST date falls in, for headings. */
export function formatIstMonth(date: string): string {
  const match = DATE_RE.exec(date ?? '');
  if (!match) return '';
  const month = MONTH_SHORT[Number(match[2]) - 1];
  return month ? `${month} ${match[1]}` : '';
}
