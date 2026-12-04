import { OfficeOperationExpenseInput } from './officeOperationExpenseStore';
import {
  ITEM_FROM_DEPARTMENT_MASTER,
  USECASE_FREE_TEXT,
  isValidOfficeLocation,
  itemIsFreeText
} from './officeOperationExpenseOptions';
import { getExpenseOptions } from './officeExpenseOptionStore';
import { listActiveDepartments } from './departmentStore';

export type ParseResult = { data: OfficeOperationExpenseInput } | { error: string };

/** One month of the register, as the filter names it. 1-12, not JS's 0-11. */
export interface ExpenseMonth {
  year: number;
  month: number;
}

/**
 * The half-open date window a month range covers: from the 1st of `from`, up
 * to but NOT including the 1st of the month after `to`.
 *
 * Half-open rather than "the last day of `to`" so February, leap years and
 * 30-vs-31-day months need no special case — and December correctly rolls
 * into January of the next year, which is the one place this is easy to get
 * wrong.
 */
export function monthRangeBounds(from: ExpenseMonth, to: ExpenseMonth): { startDate: string; endDateExclusive: string } {
  const endMonth = to.month === 12 ? 1 : to.month + 1;
  const endYear = to.month === 12 ? to.year + 1 : to.year;
  return {
    startDate: `${from.year}-${String(from.month).padStart(2, '0')}-01`,
    endDateExclusive: `${endYear}-${String(endMonth).padStart(2, '0')}-01`
  };
}

/** The filter's raw query values, exactly as URLSearchParams hands them over. */
export interface RawMonthRange {
  year?: string | null;
  month?: string | null;
  fromYear?: string | null;
  fromMonth?: string | null;
  toYear?: string | null;
  toMonth?: string | null;
}

/** A month as a single comparable integer, so ranges can be ordered. */
function monthIndex(m: ExpenseMonth): number {
  return m.year * 12 + m.month;
}

/** A sane 1-12 month, or the fallback. Rejects NaN, 0, 13, negatives, ''. */
function clampMonth(raw: string | null | undefined, fallback: number): number {
  const n = Number(raw);
  return raw !== null && raw !== undefined && raw !== '' && Number.isInteger(n) && n >= 1 && n <= 12 ? n : fallback;
}

/** A sane 4-digit year, or the fallback. */
function clampYear(raw: string | null | undefined, fallback: number): number {
  const n = Number(raw);
  return raw !== null && raw !== undefined && raw !== '' && Number.isInteger(n) && n >= 2000 && n <= 2100 ? n : fallback;
}

/**
 * The month range the register should show, from the filter's query values.
 *
 * Layered fallbacks, so every older caller keeps working: each end of the
 * range falls back to the single-month `year`/`month` pair this endpoint has
 * always taken, which itself falls back to `fallback` (the current month). A
 * request carrying only year/month therefore resolves to that one month —
 * from and to equal — and a request carrying nothing resolves to this month.
 *
 * A backwards range is swapped rather than rejected. Picking August-to-June in
 * the UI otherwise returns an empty register, which reads as "there were no
 * expenses" instead of "you picked the ends the wrong way round".
 *
 * Out-of-range and unparseable values fall back rather than erroring: this is
 * a read-only filter, and showing the current month beats a 400 for a stray
 * `?month=0` in somebody's bookmark.
 */
export function resolveMonthRange(raw: RawMonthRange, fallback: ExpenseMonth): { from: ExpenseMonth; to: ExpenseMonth } {
  const year = clampYear(raw.year, fallback.year);
  const month = clampMonth(raw.month, fallback.month);

  let from: ExpenseMonth = { year: clampYear(raw.fromYear, year), month: clampMonth(raw.fromMonth, month) };
  let to: ExpenseMonth = { year: clampYear(raw.toYear, year), month: clampMonth(raw.toMonth, month) };
  if (monthIndex(from) > monthIndex(to)) [from, to] = [to, from];

  return { from, to };
}

// Shared by POST (create) and PUT (edit) so the two can't drift on what counts
// as a valid entry — the edit path stays exactly as strict as the create path.
// Returns a discriminated result rather than throwing, so the routes keep
// answering with a 400 and a real message instead of a 500 via apiErrorResponse.
//
// Both picklist fields are validated against the same option lists the form
// renders from (lib/officeOperationExpenseOptions.ts), so a hand-rolled
// request can't put a value into the register that the UI would never offer.
export async function parseExpenseBody(body: Record<string, unknown>, opts: { draft?: boolean; today?: string } = {}): Promise<ParseResult> {
  if (opts.draft) return parseDraftExpenseBody(body, opts.today || new Date().toISOString().slice(0, 10));
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

  const date = str(body.date);
  const officeLocation = str(body.officeLocation);
  const usecase = str(body.usecase);
  const usecaseDetail = str(body.usecaseDetail);
  const itemName = str(body.itemName);
  // Several sub-items may be picked on one entry. Duplicates are collapsed and
  // blanks dropped so the stored array is exactly what was chosen.
  const itemSubNames = Array.isArray(body.itemSubNames)
    ? [...new Set(body.itemSubNames.map((v: unknown) => str(v)).filter(Boolean))]
    : [];
  // description is free-text and optional; remarks now holds the required
  // "Paid By" name — one of PAID_BY_OPTIONS, or a typed name when the form's
  // 'Other' option was picked (see officeOperationExpenseOptions.ts).
  const description = str(body.description);
  const remarks = str(body.remarks);
  const amount = Number(body.amount);

  // Item Qty is optional. Absent / null / '' all mean "not specified" and
  // store NULL. A value that IS supplied still has to be a sane positive
  // number — accepting -3 or 'abc' would just move the bad data downstream.
  // Checked before the required-field guards below so a garbage qty reports
  // its own error rather than being masked by an unrelated one.
  const rawQty = body.itemQty;
  const qtyOmitted = rawQty === undefined || rawQty === null || String(rawQty).trim() === '';
  let itemQty: number | null = null;
  if (!qtyOmitted) {
    const parsedQty = Number(rawQty);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) return { error: 'Item Qty must be greater than zero when provided' };
    itemQty = parsedQty;
  }

  if (!date) return { error: 'Date is required' };
  if (!officeLocation) return { error: 'Office Location is required' };
  if (!isValidOfficeLocation(officeLocation)) return { error: `"${officeLocation}" is not a valid office location` };
  // Checked against the RESOLVED vocabulary, not the hardcoded constants —
  // the lists are editable (lib/officeExpenseOptionStore.ts), so validating
  // against the code would reject a category someone just added.
  const options = await getExpenseOptions();
  if (!usecase) return { error: 'Category is required' };
  if (!options.usecases.includes(usecase)) return { error: `"${usecase}" is not a valid category` };
  if (!itemName) return { error: 'Expense Head is required' };
  if (!options.items.includes(itemName)) return { error: `"${itemName}" is not a valid item` };
  // Not checked against PAID_BY_OPTIONS: picking 'Other' in the form means
  // the client already resolved this to a typed name, which by definition
  // isn't one of the fixed options — only "something was provided" matters
  // here.
  if (!remarks) return { error: 'Paid By is required' };
  if (!Number.isFinite(amount) || amount <= 0) return { error: 'Amount must be greater than zero' };

  // A usecase with a fixed sub-list must carry one of its values; 'Other' must
  // carry the free-typed label (that's the only thing telling one 'Other' row
  // from another); a usecase with neither stores nothing.
  const usecaseSubs = options.usecaseSubOptions[usecase];
  const usecaseHasDetail = !!usecaseSubs || usecase === USECASE_FREE_TEXT;
  if (usecaseSubs) {
    if (!usecaseDetail) return { error: `Select which ${usecase.toLowerCase()} this is` };
    if (!usecaseSubs.includes(usecaseDetail)) return { error: `"${usecaseDetail}" is not a valid ${usecase} option` };
  } else if (usecase === USECASE_FREE_TEXT && !usecaseDetail) {
    return { error: 'Describe the category' };
  }

  const subNameError = await validateItemSubNames(itemName, itemSubNames, options.itemSubOptions);
  if (subNameError) return { error: subNameError };

  return {
    data: {
      date,
      office_location: officeLocation,
      usecase,
      usecase_detail: usecaseHasDetail ? usecaseDetail : '',
      item_name: itemName,
      item_sub_names: itemSubNames,
      item_qty: itemQty,
      amount,
      description,
      remarks
    }
  };
}

const DRAFT_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DRAFT_TEXT_MAX = 255;
const DRAFT_LONG_TEXT_MAX = 5000;

/**
 * A DRAFT entry: nothing is required, because a draft is by definition
 * unfinished — but whatever IS filled in must still be valid (a real date, an
 * office/category/expense head from the lists, a non-negative amount, text of
 * a sane length). Submitting the draft runs parseExpenseBody's full rules, so
 * nothing incomplete ever reaches the register or Accounts.
 *
 * The columns a draft must still fill (date, usecase, item_name, amount are
 * NOT NULL) get placeholders: `today`, '' and 0.
 */
async function parseDraftExpenseBody(body: Record<string, unknown>, today: string): Promise<ParseResult> {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const tooLong = [body.usecaseDetail, body.remarks, body.itemName, body.usecase, body.officeLocation]
    .some((v) => str(v).length > DRAFT_TEXT_MAX) || str(body.description).length > DRAFT_LONG_TEXT_MAX;
  if (tooLong) return { error: 'One of the fields is too long' };

  const date = str(body.date);
  if (date && (!DRAFT_DATE.test(date) || Number.isNaN(new Date(`${date}T00:00:00Z`).getTime()))) return { error: 'Date is not a valid date' };
  const officeLocation = str(body.officeLocation);
  if (officeLocation && !isValidOfficeLocation(officeLocation)) return { error: `"${officeLocation}" is not a valid office location` };

  const options = await getExpenseOptions();
  const usecase = str(body.usecase);
  if (usecase && !options.usecases.includes(usecase)) return { error: `"${usecase}" is not a valid category` };
  const itemName = str(body.itemName);
  if (itemName && !options.items.includes(itemName)) return { error: `"${itemName}" is not a valid item` };
  const usecaseDetail = str(body.usecaseDetail);
  const usecaseSubs = usecase ? options.usecaseSubOptions[usecase] : undefined;
  if (usecaseSubs && usecaseDetail && !usecaseSubs.includes(usecaseDetail)) return { error: `"${usecaseDetail}" is not a valid ${usecase} option` };

  const itemSubNames = Array.isArray(body.itemSubNames)
    ? [...new Set(body.itemSubNames.map((v: unknown) => str(v)).filter(Boolean))]
    : [];
  if (itemSubNames.some((n) => n.length > DRAFT_TEXT_MAX)) return { error: 'One of the item names is too long' };

  const rawQty = body.itemQty;
  let itemQty: number | null = null;
  if (!(rawQty === undefined || rawQty === null || String(rawQty).trim() === '')) {
    const parsedQty = Number(rawQty);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) return { error: 'Item Qty must be greater than zero when provided' };
    itemQty = parsedQty;
  }
  const rawAmount = body.amount;
  const amount = rawAmount === undefined || rawAmount === null || String(rawAmount).trim() === '' ? 0 : Number(rawAmount);
  if (!Number.isFinite(amount) || amount < 0) return { error: 'Amount must be a positive number' };

  return {
    data: {
      date: date || today,
      office_location: officeLocation,
      usecase,
      usecase_detail: usecaseDetail,
      item_name: itemName,
      item_sub_names: itemSubNames,
      item_qty: itemQty,
      amount,
      description: str(body.description),
      remarks: str(body.remarks)
    }
  };
}

// 'Department' resolves its options from Department Master (a DB read) rather
// than the static ITEM_SUB_OPTIONS map, so it can't be folded into the
// synchronous checks above. Every other item reads ITEM_SUB_OPTIONS; an item
// with no entry there (Water Jug, Porter, Courier and Postage, Miscellaneous,
// Electricity, Internet, CUG) has no sub-categories and so accepts an empty
// selection.
//
// Several values may be chosen, so every one of them is checked — a single bad
// entry in an otherwise valid list is still rejected.
async function validateItemSubNames(itemName: string, itemSubNames: string[],
  itemSubOptions: Record<string, string[]>): Promise<string | null> {
  if (itemName === ITEM_FROM_DEPARTMENT_MASTER) {
    if (!itemSubNames.length) return 'Select at least one department';
    const departments = await listActiveDepartments();
    const invalid = itemSubNames.find((n) => !departments.some((d) => d.name === n));
    return invalid ? `"${invalid}" is not an active department` : null;
  }

  // No fixed list at all for these — one typed description is the whole
  // answer (see ITEM_FREE_TEXT_ITEMS' own doc comment).
  if (itemIsFreeText(itemName)) {
    if (!itemSubNames.length || !itemSubNames[0]?.trim()) return `Describe the ${itemName} expense`;
    if (itemSubNames.length > 1) return `Only one description is expected for ${itemName}`;
    return null;
  }

  const subs = itemSubOptions[itemName];
  if (!subs?.length) return null;
  if (!itemSubNames.length) return `Select at least one Item Name for ${itemName}`;
  const invalid = itemSubNames.filter((n) => !subs.includes(n));
  if (!invalid.length) return null;
  // Not one of the fixed options — allowed ONLY as the single typed
  // description standing in for 'Other' (the client never submits the
  // literal word "Other"; see handleSubmit in OfficeOperationExpensesView),
  // same reasoning as Paid By's free-typed name.
  if (!subs.includes('Other')) return `"${invalid[0]}" is not a valid Item Name for ${itemName}`;
  if (invalid.length > 1) return `Only one custom Item Name can be typed for ${itemName}`;
  return null;
}
