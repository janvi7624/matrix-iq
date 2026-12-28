import { Model, Op } from 'sequelize';
import { OfficeOperationExpenseRecord } from './types';
import { db, isUuid } from './db';
import { DRAFT_STATUS } from './entryDraft';
// The month-range date maths lives next to the filter parsing, where it is
// pure and covered by tests without pulling this module's DB layer in.
import { ExpenseMonth, monthRangeBounds } from './officeOperationExpenseValidation';

// Same private helper the other stores each define (see e.g.
// lib/marketingRequestStore.ts) — a raw Sequelize DATE comes back as a Date
// object, and String()-ing it would emit a locale string like
// "Mon Aug 31 2026 11:28:49 GMT+0530" instead of an ISO timestamp.
function isoOrEmpty(value: unknown): string {
  if (!value) return '';
  return value instanceof Date ? value.toISOString() : String(value);
}

// `position` is the row's place in the date-ordered register, and it is what
// becomes the visible Sr No. The stored sr_no column is NOT shown: it comes
// from a global Postgres sequence, so it keeps counting across months and
// leaves gaps wherever a row was deleted (0002, 0003, 0007…). What HR wants on
// the register is a plain running number, so the serial is derived from
// position at read time and the stored column is kept only as the stable
// creation-order tiebreaker for rows sharing a date.
function toRecord(row: Model, position?: number): OfficeOperationExpenseRecord {
  const p = row.get({ plain: true }) as Record<string, unknown>;
  const creatorObj = p.creator as Record<string, unknown> | undefined;
  return {
    id: p.id as string,
    sr_no: position ?? (Number(p.sr_no) || 0),
    // `underscored: true` snake-cases the COLUMN but leaves the model
    // attribute as createdAt/updatedAt, so `.get({ plain: true })` keys these
    // in camelCase — reading p.created_at here silently yielded '' on every
    // record. The snake_case fallback covers the explicitly-declared columns
    // in case these are ever defined as real attributes.
    created_at: isoOrEmpty(p.createdAt ?? p.created_at),
    updated_at: isoOrEmpty(p.updatedAt ?? p.updated_at),
    created_by: (creatorObj?.username as string) ?? '',
    creator_name: (creatorObj?.name as string) || (creatorObj?.username as string) || '',
    date: p.date ? String(p.date) : '',
    usecase: (p.usecase as string) ?? '',
    usecase_detail: (p.usecase_detail as string) ?? '',
    item_name: (p.item_name as string) ?? '',
    item_sub_names: (p.item_sub_names as string[]) ?? [],
    // Preserved as null rather than coerced to 0 — "not specified" and "zero"
    // are different things, and Number(null) would quietly report 0.
    item_qty: p.item_qty === null || p.item_qty === undefined ? null : Number(p.item_qty),
    amount: Number(p.amount) || 0,
    description: (p.description as string) ?? '',
    remarks: (p.remarks as string) ?? '',
    office_location: (p.office_location as string) ?? '',
    is_draft: p.payment_status === DRAFT_STATUS
  };
}

// paranoid: false — users are soft-deleted (Exit employee → Delete account).
// Their past expenses must still show who they were, not "Unknown".
const INCLUDE_CREATOR = [{ get model() { return db.User; }, as: 'creator', paranoid: false, attributes: ['id', 'username', 'name'] }];

export interface OfficeOperationExpenseInput {
  date: string;
  usecase: string;
  usecase_detail: string;
  item_name: string;
  item_sub_names: string[];
  item_qty: number | null;
  amount: number;
  description: string;
  // "Paid By" — one of PAID_BY_OPTIONS, or a typed name when the form's
  // 'Other' option was picked (officeOperationExpenseOptions.ts). Kept on
  // the `remarks` column rather than a new one; see that file's comment for
  // why this isn't the same as the row's own `paid_by` UUID column (a
  // separate, Accounts-owned concept).
  remarks: string;
  office_location: string;
}

// Every field a client is allowed to change on an existing row. `sr_no`,
// `created_by`, and the timestamps are absent on purpose — the serial is
// DB-assigned and permanent, and attribution shouldn't be rewritable from a
// PATCH body (same allow-list approach as lib/reimbursementStore.ts's update).
const EDITABLE_FIELDS = ['date', 'usecase', 'usecase_detail', 'item_name', 'item_sub_names', 'item_qty', 'amount', 'description', 'remarks', 'office_location'];

// This module is HR-only (see lib/officeOperationExpenseAccess.ts), so there's
// no own-records-vs-everyone scoping to apply the way the org-wide modules
// need: everyone who can reach it at all sees the whole register. Access is
// decided before this store is ever called.
/**
 * Every expense dated inside the INCLUSIVE month range `from`..`to`.
 *
 * A single month is the range where from and to are equal, which is what the
 * filter sends by default — so the ordinary case stays one month and the
 * range is not a second code path to keep in step.
 *
 * The date window itself comes from monthRangeBounds (pure, and tested), and
 * the caller is responsible for ordering the two ends: resolveMonthRange
 * swaps them if they arrive backwards.
 */
async function list(from: ExpenseMonth, to: ExpenseMonth): Promise<OfficeOperationExpenseRecord[]> {
  const { startDate, endDateExclusive } = monthRangeBounds(from, to);

  const rows = await db.OfficeOperationExpense.findAll({
    where: { date: { [Op.gte]: startDate, [Op.lt]: endDateExclusive } } as never,
    include: INCLUDE_CREATOR as never,
    // Date first, then creation order for entries sharing a date, so the
    // numbering below is stable and reproducible.
    order: [['date', 'ASC'], ['sr_no', 'ASC']]
  });
  // 1, 2, 3 … down the whole range, with no gaps — renumbering itself
  // whenever an entry is added or removed. Across a multi-month range the
  // numbering runs continuously rather than restarting each month, so the
  // exported sheet reads as one register. Drafts aren't in the register yet,
  // so they take no number (sr_no 0) and leave no gap.
  let position = 0;
  return rows.map((row) => {
    const isDraft = (row.get({ plain: true }) as Record<string, unknown>).payment_status === DRAFT_STATUS;
    return toRecord(row, isDraft ? 0 : ++position);
  });
}

async function findById(id: string): Promise<OfficeOperationExpenseRecord | null> {
  if (!isUuid(id)) return null;
  const row = await db.OfficeOperationExpense.findByPk(id, { include: INCLUDE_CREATOR as never });
  return row ? toRecord(row) : null;
}

async function create(viewerUsername: string, data: OfficeOperationExpenseInput, opts: { draft?: boolean } = {}): Promise<OfficeOperationExpenseRecord> {
  const viewer = await db.User.findOne({ where: { username: viewerUsername } as never, attributes: ['id'] });
  if (!viewer) throw new Error('User not found');
  const viewerId = (viewer.get({ plain: true }) as Record<string, unknown>).id as string;

  // sr_no is omitted deliberately — the column's Postgres sequence default
  // assigns it atomically (see the migration), so concurrent HR saves can't
  // collide on a serial.
  const row = await db.OfficeOperationExpense.create({
    created_by: viewerId,
    date: data.date,
    usecase: data.usecase,
    usecase_detail: data.usecase_detail,
    item_name: data.item_name,
    item_sub_names: data.item_sub_names,
    item_qty: data.item_qty,
    amount: data.amount,
    description: data.description,
    remarks: data.remarks,
    office_location: data.office_location,
    // Accounts Payment Queue — every new entry starts life awaiting Accounts
    // confirmation; historical rows were backfilled to 'paid' by the
    // migration that added this column (see
    // db/migrations/20260912180200-office-expense-payment-fields.js).
    // A draft is held back as 'draft' — the Accounts queue only reads
    // payment_required/paid — until it is submitted (see update below).
    payment_status: opts.draft ? DRAFT_STATUS : 'payment_required'
  } as never);

  // Re-read so the response carries the sequence-assigned sr_no and the
  // creator's display name, neither of which the create() instance has.
  const created = await db.OfficeOperationExpense.findByPk(
    (row.get({ plain: true }) as Record<string, unknown>).id as string,
    { include: INCLUDE_CREATOR as never }
  );
  return toRecord(created!);
}

// opts.submit turns a draft into a real entry: it enters the Accounts
// Payment Queue exactly as a fresh create would.
async function update(id: string, patch: Record<string, unknown>, opts: { submit?: boolean } = {}): Promise<OfficeOperationExpenseRecord | null> {
  if (!isUuid(id)) return null;
  const row = await db.OfficeOperationExpense.findByPk(id);
  if (!row) return null;

  const attrs: Record<string, unknown> = {};
  for (const key of EDITABLE_FIELDS) {
    if (patch[key] !== undefined) attrs[key] = patch[key];
  }
  if (opts.submit && row.get('payment_status') === DRAFT_STATUS) attrs.payment_status = 'payment_required';
  if (Object.keys(attrs).length) await row.update(attrs as never);

  const updated = await db.OfficeOperationExpense.findByPk(id, { include: INCLUDE_CREATOR as never });
  return toRecord(updated!);
}

async function remove(id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const row = await db.OfficeOperationExpense.findByPk(id);
  if (!row) return false;
  await row.destroy();
  return true;
}

export const officeOperationExpenseStore = { list, findById, create, update, remove };
