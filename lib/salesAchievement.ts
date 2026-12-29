import { QueryTypes } from 'sequelize';
import { db, sequelize } from './db';
import { sqlOrgId } from './tenant/scoping';
import { periodEndExclusive, periodContainingDate, TargetPeriodType } from './targetPeriod';
import { findSalesTarget } from './salesTargetStore';
import { istInstant, addDays } from './dailyReportTime';
import { pageRead } from './pageRead';

// The single authoritative "Won + Closed + Billing" calculation. Every
// consumer (summary cards, employee table, drilldown modal, Performance
// Graph hook) calls through here — there is exactly one place achievement
// could ever be computed inconsistently or double-counted, and it's this one,
// always re-derived live from Quotation/Project rows, never stored.
//
// Qualifying = Quotation.status='approved' AND it has a project_id AND that
// Project has status='won' AND stage='completed'. A quotation with no
// project_id never qualifies, even if approved (confirmed business rule —
// there's no other way to verify a standalone quotation was actually
// "closed", only "the client accepted the price"). Attributed to the period
// containing the quotation's created_at (the only timestamp on a qualifying
// quotation that means "when this happened").
//
// "Attributed to employeeId" means whoever the quotation NAMES as its
// salesperson — prepared_by_user_id, falling back to the prepared_by name
// for a quotation old enough not to have captured the id — never the
// quotation's own created_by. Maulik or Khushi filing a quote "as Mahendra"
// (lib/quotationOnBehalf.ts) has to land the achievement on Mahendra, full
// stop, same simple rule lib/salesTeamSummary.ts applies for its Billing
// column.
export type TargetStatus = 'not_started' | 'on_track' | 'at_risk' | 'achieved' | 'exceeded';

export interface AchievementResult {
  employeeId: string;
  achievedAmount: number;
  qualifyingQuotationIds: string[];
}

export interface QualifyingQuotation {
  id: string;
  quotationNumber: string;
  clientName: string;
  total: number;
  createdAt: string;
  projectId: string;
}

export interface TargetSnapshot {
  periodType: TargetPeriodType;
  displayPeriod: string;
  targetAmount: number;
  achievedAmount: number;
  achievementPercent: number;
  status: TargetStatus;
}

function toNumber(v: unknown): number {
  return Number(v) || 0;
}

// Who a qualifying quotation actually counts for — prepared_by_user_id when
// captured, else the prepared_by name resolved through `nameToId` (a legacy
// quotation old enough to predate that id column), else created_by as the
// last resort (predates prepared_by entirely). Never created_by on its own:
// that's whoever's session physically submitted the form, which is a
// technical/ops account whenever a quotation was filed on a sales person's
// behalf (lib/quotationOnBehalf.ts).
export function resolveQuotationOwner(plain: Record<string, unknown>, nameToId: Map<string, string>): string | undefined {
  const preparedByUserId = plain.prepared_by_user_id as string | null;
  if (preparedByUserId) return preparedByUserId;
  const preparedByName = (plain.prepared_by as string | null)?.trim();
  if (preparedByName) {
    const id = nameToId.get(preparedByName);
    if (id) return id;
  }
  return (plain.created_by as string | null) || undefined;
}

// name -> id for every active user, cached per call rather than per-module:
// this runs rarely enough (Target cards, employee table, drilldown — not a
// hot path) that a plain query beats the staleness risk of a longer-lived
// cache, and it's one cheap indexed query either way.
export async function fetchNameToId(): Promise<Map<string, string>> {
  // Active only: a suspended/exited former employee's name should never
  // silently absorb attribution (quotation ownership, daily-report
  // auto-fetch) meant for a current one. Soft-deleted rows are already
  // excluded by the model's paranoid default.
  const rows = await db.User.findAll({ where: { status: 'active' } as never, attributes: ['id', 'name'] });
  const map = new Map<string, string>();
  for (const row of rows) {
    const name = row.get('name') as string | null;
    if (name) map.set(name, row.get('id') as string);
  }
  return map;
}

/**
 * WHICH DATE A DEAL COUNTS ON.
 *
 * The PO date — the day the customer actually committed — not the day
 * somebody typed the quotation. Those can be months apart, and bucketing by
 * the quotation date meant that closing a deal never moved the current
 * month's number: a quote raised in October and won in December scored in
 * October, a month already reported on. Measured on 2026-12-11, 4 of the 10
 * qualifying quotations landed in the wrong month this way (₹5,58,884.58),
 * which is what Bharat Kumar's "target not updated after PO added" was.
 *
 * The EARLIEST PO on the project, because that is the one that closed the
 * deal; later POs are amendments and must not drag the deal forward into a
 * new month.
 *
 * Falls back to the quotation's created_at when the project has NO PO row —
 * a deal can also be closed as won from the Installation route or by hand.
 * Without the fallback those deals would belong to no period at all and
 * would silently vanish from every target: on 2026-12-11 that was 2
 * quotations worth ₹60,91,160, far more money than the rows that move.
 */
const EFFECTIVE_DATE_SQL = `COALESCE(to_char(MIN(po.po_date), 'YYYY-MM-DD'), to_char(q.created_at, 'YYYY-MM-DD'))`;

/**
 * The qualifying quotations for a period, with the date each one counts on.
 *
 * Qualifying = approved, linked to a won project — the project join exists
 * only to enforce that (see the header comment), never to attribute; who the
 * row counts for is resolved per-row by resolveQuotationOwner once fetched.
 * Not filtered to employeeIds at the SQL level because that attribution
 * can't be expressed as a WHERE clause once it may hinge on a name lookup.
 *
 * Two steps on purpose: SQL picks the ids and their effective dates (it is
 * the only thing that can aggregate MIN(po.po_date) per quotation), then the
 * rows are loaded through the model so every caller keeps reading the same
 * plain objects, with the same associations, as before.
 */
async function fetchQualifyingRows(periodStart: string, periodEnd: string) {
  // Scoped here, not only by the model load below: unfiltered, this scanned
  // every organization's quotations on each call.
  const orgId = await sqlOrgId('sales achievement');
  const dated = await sequelize.query<{ id: string; effective_date: string }>(
    `SELECT q.id, ${EFFECTIVE_DATE_SQL} AS effective_date
       FROM quotations q
       JOIN projects p
         ON p.id = q.project_id
        AND p.status = 'won'
        AND p.deleted_at IS NULL
        AND p.organization_id = q.organization_id
       LEFT JOIN purchase_orders po
         ON po.project_id = p.id
        AND po.deleted_at IS NULL
        AND po.organization_id = q.organization_id
      WHERE q.organization_id = :orgId
        AND q.status = 'approved'
        AND q.project_id IS NOT NULL
        AND q.deleted_at IS NULL
      GROUP BY q.id, q.created_at
     HAVING ${EFFECTIVE_DATE_SQL} >= :periodStart
        AND ${EFFECTIVE_DATE_SQL} < :periodEndExclusive`,
    {
      replacements: { orgId, periodStart, periodEndExclusive: periodEndExclusive(periodEnd) },
      type: QueryTypes.SELECT
    }
  );

  // The date each quotation counts on, so computeMonthlyAchievement buckets
  // by the same rule this filtered on instead of re-deriving it.
  const effectiveDate = new Map(dated.map((r) => [r.id, r.effective_date]));
  if (!effectiveDate.size) return { rows: [], effectiveDate };

  const rows = await db.Quotation.findAll({ where: { id: [...effectiveDate.keys()] } as never });
  return { rows, effectiveDate };
}

export async function computeAchievement(employeeId: string, periodStart: string, periodEnd: string): Promise<AchievementResult> {
  const [{ rows }, nameToId] = await Promise.all([fetchQualifyingRows(periodStart, periodEnd), fetchNameToId()]);
  let achievedAmount = 0;
  const qualifyingQuotationIds: string[] = [];
  for (const row of rows) {
    const plain = row.get({ plain: true }) as Record<string, unknown>;
    if (resolveQuotationOwner(plain, nameToId) !== employeeId) continue;
    achievedAmount += toNumber(plain.total);
    qualifyingQuotationIds.push(plain.id as string);
  }
  return { employeeId, achievedAmount, qualifyingQuotationIds };
}

// One batched query for every employee in a period (the employee-wise table),
// rather than N round-trips.
export async function computeAchievementForEmployees(
  employeeIds: string[],
  periodStart: string,
  periodEnd: string
): Promise<Record<string, AchievementResult>> {
  const result: Record<string, AchievementResult> = {};
  for (const id of employeeIds) result[id] = { employeeId: id, achievedAmount: 0, qualifyingQuotationIds: [] };
  if (!employeeIds.length) return result;

  const employeeIdSet = new Set(employeeIds);
  const [{ rows }, nameToId] = await Promise.all([fetchQualifyingRows(periodStart, periodEnd), fetchNameToId()]);
  for (const row of rows) {
    const plain = row.get({ plain: true }) as Record<string, unknown>;
    const employeeId = resolveQuotationOwner(plain, nameToId);
    if (!employeeId || !employeeIdSet.has(employeeId)) continue;
    result[employeeId].achievedAmount += toNumber(plain.total);
    result[employeeId].qualifyingQuotationIds.push(plain.id as string);
  }
  return result;
}

/**
 * computeAchievementForEmployees for several periods at once, in the order
 * given. The deals and the staff names are read once over the whole span
 * instead of once per period, and people opening the main page at the same
 * moment share that read: neither depends on who is asking.
 */
export async function computeAchievementsByPeriod(
  employeeIds: string[],
  periods: { periodStart: string; periodEnd: string }[]
): Promise<Record<string, AchievementResult>[]> {
  const results = periods.map(() => Object.fromEntries(employeeIds.map((id): [string, AchievementResult] => [id, { employeeId: id, achievedAmount: 0, qualifyingQuotationIds: [] }])));
  if (!employeeIds.length || !periods.length) return results;

  // 'YYYY-MM-DD' strings, so text order is date order.
  const from = periods.map((p) => p.periodStart).sort()[0];
  const to = periods.map((p) => p.periodEnd).sort()[periods.length - 1];
  const [{ rows, effectiveDate }, nameToId] = await Promise.all([
    pageRead(`won-deals:${from}:${to}`, 'all', () => fetchQualifyingRows(from, to)),
    pageRead('staff-names', 'all', fetchNameToId)
  ]);
  for (const row of rows) {
    const plain = row.get({ plain: true }) as Record<string, unknown>;
    const id = plain.id as string;
    const date = effectiveDate.get(id);
    const owner = resolveQuotationOwner(plain, nameToId);
    if (!date || !owner) continue;
    periods.forEach((p, i) => {
      const mine = results[i][owner];
      if (!mine || date < p.periodStart || date > p.periodEnd) return;
      mine.achievedAmount += toNumber(plain.total);
      mine.qualifyingQuotationIds.push(id);
    });
  }
  return results;
}

// Same attribution rule as fetchQualifyingRows/resolveQuotationOwner above —
// this drilldown has to list exactly the quotations computeAchievement
// summed for this employee, or the modal total and the card total disagree.
export async function listQualifyingQuotations(employeeId: string, periodStart: string, periodEnd: string): Promise<QualifyingQuotation[]> {
  const [{ rows }, nameToId] = await Promise.all([fetchQualifyingRows(periodStart, periodEnd), fetchNameToId()]);
  return rows
    .map((row) => row.get({ plain: true }) as Record<string, unknown>)
    .filter((plain) => resolveQuotationOwner(plain, nameToId) === employeeId)
    .sort((a, b) => {
      const at = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ''));
      return at(b.createdAt).localeCompare(at(a.createdAt));
    })
    .map((plain) => ({
      id: plain.id as string,
      quotationNumber: (plain.quotation_number as string) ?? '',
      clientName: (plain.client_name as string) || (plain.client_company as string) || '',
      total: toNumber(plain.total),
      createdAt: plain.createdAt instanceof Date ? plain.createdAt.toISOString() : String(plain.createdAt ?? ''),
      projectId: (plain.project_id as string) ?? ''
    }));
}

// Simple, explainable thresholds — no existing status-band convention to
// match, so this is deliberately the simplest rule that satisfies "exceeded
// beats achieved beats on-track beats at-risk":
//   no target row                          -> not_started
//   ratio >= 110%                          -> exceeded
//   ratio >= 100%                          -> achieved
//   period ended, ratio < 100%             -> at_risk
//   period ongoing, pacing >= elapsed time -> on_track
//   otherwise                              -> at_risk
export function computeStatus(targetAmount: number, achievedAmount: number, periodStart: string, periodEnd: string, now: Date = new Date()): TargetStatus {
  if (!targetAmount) return 'not_started';
  const ratio = achievedAmount / targetAmount;
  if (ratio >= 1.1) return 'exceeded';
  if (ratio >= 1) return 'achieved';

  // periodStart/periodEnd are bare 'YYYY-MM-DD' IST calendar dates — parsed
  // explicitly as IST instants (via lib/dailyReportTime.ts) rather than
  // `new Date(periodStart + 'T00:00:00')`, which JS reads as the SERVER's
  // local time and silently drifts by the server/IST offset on anything but
  // an IST-clocked machine.
  const start = istInstant(periodStart, '00:00').getTime();
  const end = istInstant(addDays(periodEnd, 1), '00:00').getTime() - 1;
  const nowMs = now.getTime();

  if (nowMs > end) return 'at_risk';

  const elapsedRatio = Math.min(1, Math.max(0, (nowMs - start) / (end - start)));
  if (ratio >= elapsedRatio) return 'on_track';
  return 'at_risk';
}

// Performance Graph hook — "how is this employee doing against their current
// period's target," gated by the caller checking canManageTargets first.
// Defaults to the monthly period, the finest-grained one, since that's the
// most useful at-a-glance figure on a person's dashboard.
export async function currentPeriodSnapshot(employeeId: string, periodType: TargetPeriodType = 'monthly'): Promise<TargetSnapshot | null> {
  const period = periodContainingDate(periodType);
  const target = await findSalesTarget(employeeId, periodType, period.periodStart);
  if (!target) return null;

  const { achievedAmount } = await computeAchievement(employeeId, period.periodStart, period.periodEnd);
  const achievementPercent = target.targetAmount > 0 ? Math.round((achievedAmount / target.targetAmount) * 100) : 0;
  const status = computeStatus(target.targetAmount, achievedAmount, period.periodStart, period.periodEnd);

  return { periodType, displayPeriod: target.displayPeriod, targetAmount: target.targetAmount, achievedAmount, achievementPercent, status };
}

// Achievement split across a list of consecutive months, from ONE query over
// the whole span rather than a round-trip per month. Same row set and same
// attribution rule as computeAchievement above — this module stays the only
// place achievement is derived — so summing every bucket returned here equals
// computeAchievement over the same span exactly.
//
// A row lands in the month of its EFFECTIVE date — the PO date, or its
// created_at when the project has no PO (see EFFECTIVE_DATE_SQL). That date
// comes back from SQL as a plain 'YYYY-MM-DD' string, so slicing the month
// off it needs no timezone reasoning and cannot drift across a month
// boundary the way the old Date-based bucketing could.
export async function computeMonthlyAchievement(
  employeeId: string,
  months: { key: string; periodStart: string; periodEnd: string }[]
): Promise<Record<string, number>> {
  const buckets: Record<string, number> = {};
  for (const month of months) buckets[month.key] = 0;
  if (!months.length) return buckets;

  const spanStart = months[0].periodStart;
  const spanEnd = months[months.length - 1].periodEnd;
  const [{ rows, effectiveDate }, nameToId] = await Promise.all([
    fetchQualifyingRows(spanStart, spanEnd),
    fetchNameToId()
  ]);

  for (const row of rows) {
    const plain = row.get({ plain: true }) as Record<string, unknown>;
    if (resolveQuotationOwner(plain, nameToId) !== employeeId) continue;
    // 'YYYY-MM' — identical in shape to the month keys
    // listPeriodOptions('monthly', fy) produces, which are always the 1st.
    const key = (effectiveDate.get(plain.id as string) ?? '').slice(0, 7);
    if (key in buckets) buckets[key] += toNumber(plain.total);
  }
  return buckets;
}
