import { Model, Op, UniqueConstraintError } from 'sequelize';
import { db, isUuid, sequelize } from './db';
import { TargetPeriodType } from './targetPeriod';

export class DuplicateTargetError extends Error {
  constructor() {
    super('A target already exists for this employee and period');
    this.name = 'DuplicateTargetError';
  }
}

export interface SalesTargetRecord {
  id: string;
  employeeId: string;
  employeeUsername: string;
  employeeName: string;
  periodType: TargetPeriodType;
  periodStart: string;
  periodEnd: string;
  displayPeriod: string;
  fiscalYear: string;
  targetAmount: number;
  notes: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSalesTargetInput {
  employeeId: string;
  periodType: TargetPeriodType;
  periodStart: string;
  periodEnd: string;
  displayPeriod: string;
  fiscalYear: string;
  targetAmount: number;
  notes?: string;
  createdBy: string; // creator's user id
}

export interface UpdateSalesTargetInput {
  targetAmount?: number;
  notes?: string;
  updatedBy: string; // updater's user id
}

const INCLUDE_EMPLOYEE = [{ get model() { return db.User; }, as: 'employee', attributes: ['id', 'username', 'name'] }];

function isoOrEmpty(value: unknown): string {
  if (!value) return '';
  return value instanceof Date ? value.toISOString() : String(value);
}

function toRecord(row: Model): SalesTargetRecord {
  const plain = row.get({ plain: true }) as Record<string, unknown>;
  const employee = plain.employee as { id?: string; username?: string; name?: string } | null;
  return {
    id: plain.id as string,
    employeeId: (plain.employee_id as string) ?? '',
    employeeUsername: employee?.username ?? '',
    employeeName: employee?.name ?? employee?.username ?? '',
    periodType: plain.period_type as TargetPeriodType,
    periodStart: plain.period_start ? String(plain.period_start) : '',
    periodEnd: plain.period_end ? String(plain.period_end) : '',
    displayPeriod: (plain.display_period as string) ?? '',
    fiscalYear: (plain.fiscal_year as string) ?? '',
    targetAmount: Number(plain.target_amount) || 0,
    notes: (plain.notes as string) ?? '',
    createdBy: (plain.created_by as string) ?? '',
    updatedBy: (plain.updated_by as string) ?? '',
    createdAt: isoOrEmpty(plain.createdAt),
    updatedAt: isoOrEmpty(plain.updatedAt)
  };
}

export async function createSalesTarget(input: CreateSalesTargetInput): Promise<SalesTargetRecord> {
  try {
    const row = await db.SalesTarget.create({
      employee_id: input.employeeId,
      period_type: input.periodType,
      period_start: input.periodStart,
      period_end: input.periodEnd,
      display_period: input.displayPeriod,
      fiscal_year: input.fiscalYear,
      target_amount: input.targetAmount,
      notes: input.notes || '',
      created_by: input.createdBy,
      updated_by: input.createdBy
    } as never);
    const withAssoc = await db.SalesTarget.findByPk(row.get('id') as string, { include: INCLUDE_EMPLOYEE as never });
    return toRecord(withAssoc as Model);
  } catch (error) {
    if (error instanceof UniqueConstraintError) throw new DuplicateTargetError();
    throw error;
  }
}

// Create-or-replace a whole batch of periods for one employee in one go —
// what setting targets now does, since the 12 entered months also determine
// every quarter, half and the year (see lib/targetRollup.ts). One
// transaction: a half-applied write would leave the quarters disagreeing with
// the months they are the sum of, which is exactly the state this prevents.
//
// Matched on the same (employee, period_type, period_start) key the unique
// index uses, so an existing period is updated rather than colliding with it.
// `notes` is only written when given: re-pricing a year shouldn't wipe the
// commentary somebody wrote on one of its months.
export async function upsertSalesTargets(
  employeeId: string,
  rows: {
    periodType: TargetPeriodType;
    periodStart: string;
    periodEnd: string;
    displayPeriod: string;
    fiscalYear: string;
    targetAmount: number;
  }[],
  actorId: string,
  notes?: string
): Promise<{ created: number; updated: number }> {
  let created = 0;
  let updated = 0;

  await sequelize.transaction(async (transaction) => {
    for (const row of rows) {
      const existing = await db.SalesTarget.findOne({
        where: { employee_id: employeeId, period_type: row.periodType, period_start: row.periodStart } as never,
        transaction
      });

      if (existing) {
        const attrs: Record<string, unknown> = {
          period_end: row.periodEnd,
          display_period: row.displayPeriod,
          fiscal_year: row.fiscalYear,
          target_amount: row.targetAmount,
          updated_by: actorId
        };
        if (notes !== undefined) attrs.notes = notes;
        await existing.update(attrs as never, { transaction });
        updated += 1;
      } else {
        await db.SalesTarget.create({
          employee_id: employeeId,
          period_type: row.periodType,
          period_start: row.periodStart,
          period_end: row.periodEnd,
          display_period: row.displayPeriod,
          fiscal_year: row.fiscalYear,
          target_amount: row.targetAmount,
          notes: notes ?? '',
          created_by: actorId,
          updated_by: actorId
        } as never, { transaction });
        created += 1;
      }
    }
  });

  return { created, updated };
}

export async function updateSalesTarget(id: string, patch: UpdateSalesTargetInput): Promise<SalesTargetRecord | null> {
  if (!isUuid(id)) return null;
  const row = await db.SalesTarget.findByPk(id);
  if (!row) return null;

  const attrs: Record<string, unknown> = { updated_by: patch.updatedBy };
  if (patch.targetAmount !== undefined) attrs.target_amount = patch.targetAmount;
  if (patch.notes !== undefined) attrs.notes = patch.notes;
  await row.update(attrs as never);

  const withAssoc = await db.SalesTarget.findByPk(id, { include: INCLUDE_EMPLOYEE as never });
  return toRecord(withAssoc as Model);
}

export async function updateSalesTargetNotes(id: string, notes: string, updatedBy: string): Promise<SalesTargetRecord | null> {
  return updateSalesTarget(id, { notes, updatedBy });
}

export async function deleteSalesTarget(id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const row = await db.SalesTarget.findByPk(id);
  if (!row) return false;
  await row.destroy();
  return true;
}

export async function findSalesTargetById(id: string): Promise<SalesTargetRecord | undefined> {
  if (!isUuid(id)) return undefined;
  const row = await db.SalesTarget.findByPk(id, { include: INCLUDE_EMPLOYEE as never });
  return row ? toRecord(row) : undefined;
}

export async function findSalesTarget(employeeId: string, periodType: TargetPeriodType, periodStart: string): Promise<SalesTargetRecord | undefined> {
  if (!isUuid(employeeId)) return undefined;
  const row = await db.SalesTarget.findOne({
    where: { employee_id: employeeId, period_type: periodType, period_start: periodStart } as never,
    include: INCLUDE_EMPLOYEE as never
  });
  return row ? toRecord(row) : undefined;
}

/** findSalesTarget for several periods in one query, in the order given. */
export async function findSalesTargets(employeeId: string, periods: { periodType: TargetPeriodType; periodStart: string }[]): Promise<(SalesTargetRecord | undefined)[]> {
  if (!isUuid(employeeId) || !periods.length) return periods.map(() => undefined);
  const rows = await db.SalesTarget.findAll({
    where: { employee_id: employeeId, [Op.or]: periods.map((p) => ({ period_type: p.periodType, period_start: p.periodStart })) } as never,
    include: INCLUDE_EMPLOYEE as never
  });
  const records = rows.map(toRecord);
  return periods.map((p) => records.find((r) => r.periodType === p.periodType && r.periodStart === p.periodStart));
}

// The 12 monthly figures already on file for one employee's fiscal year,
// keyed 'YYYY-MM' the way lib/targetRollup.ts keys a month. The month rows
// are the only stored truth now — quarters/halves/year are sums of them — so
// this is what the entry form prefills from and what a single-month edit
// re-derives the rollup from.
export async function findMonthAmounts(employeeId: string, fiscalYear: string): Promise<Record<string, number>> {
  if (!isUuid(employeeId)) return {};
  const rows = await db.SalesTarget.findAll({
    where: { employee_id: employeeId, fiscal_year: fiscalYear, period_type: 'monthly' } as never
  });
  const out: Record<string, number> = {};
  for (const row of rows) {
    const plain = row.get({ plain: true }) as Record<string, unknown>;
    // period_start is the first of the month, so its 'YYYY-MM' prefix IS the
    // month key — no separate column to keep in step.
    const key = String(plain.period_start ?? '').slice(0, 7);
    if (key) out[key] = Number(plain.target_amount) || 0;
  }
  return out;
}

export interface ListSalesTargetsFilters {
  periodType: TargetPeriodType;
  periodStart: string;
  employeeIds?: string[];
}

export async function listSalesTargets(filters: ListSalesTargetsFilters): Promise<SalesTargetRecord[]> {
  const where: Record<string | symbol, unknown> = { period_type: filters.periodType, period_start: filters.periodStart };
  if (filters.employeeIds) where.employee_id = { [Op.in]: filters.employeeIds };
  const rows = await db.SalesTarget.findAll({ where: where as never, include: INCLUDE_EMPLOYEE as never });
  return rows.map(toRecord);
}
