import { db, isUuid } from './db';
import { FOLLOW_UP_DAYS } from './followUp';
import { LEAD_CLOSED_OUTCOMES } from './types';
import { leadVisibilityWhere } from './leadStore';
import { visibleRequestsWhere } from './marketingRequestStore';
import { ownDemosWhere } from './demoScheduleStore';
import { visibleChallansWhere } from './deliveryChallanStore';
import { ownTripsWhere } from './travelScheduleStore';
import { marketingReminderBand } from './marketingRequestReminder';

// The numbers on the menu, counted by the database.
//
// GET /api/sidebar runs on every page load. It used to read every lead, demo,
// challan, trip and marketing request the viewer may see — with their joins —
// to end up with five integers. Each function here is one query that returns
// only counts. They go through the models, so the organization filter and the
// soft-delete filter apply exactly as they do for the lists, and each uses
// the SAME visibility filter its list uses.
//
// tests/unit/menuBadges.db.test.ts holds these to the row-by-row rules they
// replaced; change a rule there and here together.

const DAY_MS = 24 * 60 * 60 * 1000;

// From the Sequelize that runs the query, never an import: a Literal from
// another bundled copy is refused (see ownTripsWhere in travelScheduleStore).
const literal = (sql: string) => (db.Sequelize as unknown as { literal(sql: string): never }).literal(sql);
const quote = (value: string) => (db.sequelize as unknown as { escape(v: string): string }).escape(value);
const countIf = (condition: string) => literal(`(COUNT(*) FILTER (WHERE ${condition}))::int`);
const quoteAll = (values: readonly string[]) => values.map(quote).join(', ');

type CountRow = Record<string, number>;

/**
 * `unattended`: leads given to THIS viewer that isLeadUnattended (lib/followUp.ts)
 * flags. `unassigned`: visible leads nobody has yet.
 */
export async function countLeadBadges(viewer: { userId: string; username: string }, now: Date = new Date()): Promise<{ unattended: number; unassigned: number }> {
  if (!isUuid(viewer.userId)) return { unattended: 0, unassigned: 0 };
  // The last event was FOLLOW_UP_DAYS or more ago.
  const cutoff = quote(new Date(now.getTime() - FOLLOW_UP_DAYS * DAY_MS).toISOString());
  // A promised call-back is late once a full day has passed since that date
  // began, on this server's clock: any date up to the one 24 hours ago.
  const dayAgo = new Date(now.getTime() - DAY_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  const lateCallback = quote(`${dayAgo.getFullYear()}-${pad(dayAgo.getMonth() + 1)}-${pad(dayAgo.getDate())}`);
  const [row] = (await db.Lead.findAll({
    where: (await leadVisibilityWhere(viewer.username)) as never,
    attributes: [
      [countIf('"Lead"."assigned_to_id" IS NULL'), 'unassigned'],
      [
        countIf(
          `"Lead"."assigned_to_id" = ${quote(viewer.userId)} AND "Lead"."project_id" IS NULL
           AND COALESCE("Lead"."call_outcome", '') NOT IN (${quoteAll(LEAD_CLOSED_OUTCOMES)})
           AND CASE WHEN "Lead"."call_outcome" = 'callback' AND "Lead"."callback_at" IS NOT NULL
                    THEN "Lead"."callback_at" <= ${lateCallback}
                    ELSE GREATEST("Lead"."called_at", "Lead"."assigned_at", "Lead"."created_at") <= ${cutoff} END`
        ),
        'unattended'
      ]
    ],
    raw: true
  } as never)) as unknown as CountRow[];
  return { unattended: row?.unattended ?? 0, unassigned: row?.unassigned ?? 0 };
}

/**
 * Requests waiting for review (reviewers only) plus those due today or late.
 * Grouped by status and date rather than reduced to one number, so "late" is
 * still decided by marketingReminderBand and is written down once.
 */
export async function countMarketingBadge(viewer: { userId: string }, isReviewer: boolean): Promise<number> {
  if (!isUuid(viewer.userId)) return 0;
  const groups = (await db.MarketingRequest.findAll({
    where: visibleRequestsWhere(viewer.userId, isReviewer) as never,
    attributes: [
      'status',
      [literal(`COALESCE(NULLIF("MarketingRequest"."timeline"->>'expectedDeliveryDate', ''), "MarketingRequest"."needed_by_date"::text, '')`), 'due'],
      [literal('COUNT(*)::int'), 'n']
    ],
    group: [literal('1'), literal('2')],
    raw: true
  } as never)) as unknown as { status: string; due: string; n: number }[];
  let count = 0;
  for (const g of groups) {
    if (isReviewer && g.status === 'submitted') count += g.n;
    const band = marketingReminderBand({ status: g.status, needed_by_date: g.due, timeline: null } as never);
    if (band === 'due_today' || band === 'overdue') count += g.n;
  }
  return count;
}

/** Demos waiting for an approval, and demos waiting for Back Office. `reportIds` null: every demo. */
export async function countDemoBadges(viewer: { userId: string }, reportIds: string[] | null): Promise<{ approvals: number; pendingDc: number }> {
  if (!isUuid(viewer.userId)) return { approvals: 0, pendingDc: 0 };
  const [row] = (await db.DemoSchedule.findAll({
    where: (reportIds ? ownDemosWhere(viewer.userId, reportIds) : {}) as never,
    attributes: [
      [countIf(`"DemoSchedule"."status" IN ('pending_technical', 'pending_manager')`), 'approvals'],
      [countIf(`"DemoSchedule"."status" = 'pending_backoffice'`), 'pendingDc']
    ],
    raw: true
  } as never)) as unknown as CountRow[];
  return { approvals: row?.approvals ?? 0, pendingDc: row?.pendingDc ?? 0 };
}

/** Challans prepared but not sent, and those out on a demo that is over (material to check back in). */
export async function countChallanBadge(viewer: { username: string }): Promise<number> {
  const [row] = (await db.DeliveryChallan.findAll({
    where: (await visibleChallansWhere(viewer.username)) as never,
    include: [{ model: db.DemoSchedule, as: 'demoSchedule', attributes: [], required: false }],
    attributes: [
      [
        countIf(
          `"DeliveryChallan"."status" = 'prepared'
           OR ("DeliveryChallan"."status" = 'dispatched' AND "demoSchedule"."status" = 'demo_completed'
               AND "demoSchedule"."organization_id" = "DeliveryChallan"."organization_id")`
        ),
        'n'
      ]
    ],
    raw: true
  } as never)) as unknown as CountRow[];
  return row?.n ?? 0;
}

export interface TripCount {
  status: string;
  created_by: string | null;
  n: number;
}

/** Trips per status and requester: which of them wait for this viewer is the caller's rule. `reportIds` null: every trip. */
export async function countTrips(viewer: { userId: string }, reportIds: string[] | null): Promise<TripCount[]> {
  if (!isUuid(viewer.userId)) return [];
  return (await db.TravelSchedule.findAll({
    where: (reportIds ? ownTripsWhere(viewer.userId, reportIds) : {}) as never,
    attributes: ['status', 'created_by', [literal('COUNT(*)::int'), 'n']],
    group: [literal('1'), literal('2')],
    raw: true
  } as never)) as unknown as TripCount[];
}
