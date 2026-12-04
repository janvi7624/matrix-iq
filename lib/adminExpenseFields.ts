// Which fields an Admin Expense actually has, per type — the server side of
// the same rules lib/adminExpenseRow.ts applies in the form.
//
// Moved out of app/api/admin-expenses/route.ts so it can be tested directly:
// Next restricts what a route file may export, and this is the one function
// that decides whether a submitted expense is accepted. Unchanged from the
// version that lived there; the route imports it for POST and PUT alike.

export interface ResolvedExpenseFields {
  description: string;
  from: string;
  to: string;
  resolvedDate: string;
  // Hotel's check-out, or a return flight's return date — every other
  // type/leg leaves this null. Same column, dual meaning depending on
  // `description`, same as the client's AdminEntry.check_out_date.
  checkOut: string | null;
}

// Shared by POST and PUT — was duplicated verbatim between them before,
// which is exactly the kind of thing that drifts when one gets a fix/new
// type and the other doesn't.
export function resolveExpenseFields(body: Record<string, unknown>): ResolvedExpenseFields | { error: string } {
  const { type, date, checkInDate, checkOutDate, location, fromLocation, toLocation, otherType } = body;

  if (type === 'Hotel') {
    const from = typeof location === 'string' ? location.trim() : '';
    if (!from) return { error: 'Location is required for Hotel' };
    if (!checkInDate || !checkOutDate) return { error: 'Check-in and check-out dates are required for Hotel' };
    if (checkOutDate <= checkInDate) return { error: 'Check-out date must be after check-in date' };
    return { description: 'Hotel', from, to: '', resolvedDate: checkInDate as string, checkOut: checkOutDate as string };
  }

  if (type === 'Bus Ticket' || type === 'Train Ticket' || type === 'Flight Ticket') {
    const from = typeof fromLocation === 'string' ? fromLocation.trim() : '';
    const to = typeof toLocation === 'string' ? toLocation.trim() : '';
    if (!from || !to) return { error: 'From and To are required for ticket booking' };
    if (!date) return { error: 'Travel date is required' };
    // Return-trip flights only — Bus/Train stay one-way, no return leg was
    // asked for on those. Same-day return IS allowed (unlike Hotel's
    // checkout-must-be-after-checkin rule) since a same-day round trip is
    // the whole point of this field.
    let checkOut: string | null = null;
    if (type === 'Flight Ticket' && checkOutDate) {
      if (checkOutDate < date) return { error: 'Return date cannot be before the departure date' };
      checkOut = checkOutDate as string;
    }
    return { description: type as string, from, to, resolvedDate: date as string, checkOut };
  }

  if (type === 'Visa Expense') {
    const from = typeof location === 'string' ? location.trim() : '';
    if (!date) return { error: 'Date is required' };
    return { description: 'Visa Expense', from, to: '', resolvedDate: date as string, checkOut: null };
  }

  if (type === 'Other Expense') {
    // A free-typed expense type not covered by the fixed list — the typed
    // name itself becomes `description` (same column the fixed types store
    // their own literal name in), and location is optional here (an "other"
    // expense might not have one, e.g. a courier fee).
    const description = typeof otherType === 'string' ? otherType.trim() : '';
    if (!description) return { error: 'Please specify the expense type' };
    const from = typeof location === 'string' ? location.trim() : '';
    if (!date) return { error: 'Date is required' };
    return { description, from, to: '', resolvedDate: date as string, checkOut: null };
  }

  return { error: 'Invalid type' };
}

const ADMIN_EXPENSE_TYPES = ['Hotel', 'Visa Expense', 'Bus Ticket', 'Train Ticket', 'Flight Ticket', 'Other Expense'];
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The DRAFT counterpart of resolveExpenseFields: a draft may be half-filled,
 * so nothing beyond the expense type is required — but what IS supplied must
 * still be well-formed (a real type, real YYYY-MM-DD dates, strings of a sane
 * length). Submitting the draft later runs resolveExpenseFields, so every rule
 * skipped here is applied before the entry reaches anyone.
 *
 * `today` stands in for a missing date: reimbursements.date is NOT NULL, and
 * the draft is re-validated on submit anyway.
 */
export function resolveDraftExpenseFields(body: Record<string, unknown>, today: string): ResolvedExpenseFields | { error: string } {
  const { type, date, checkInDate, checkOutDate, location, fromLocation, toLocation, otherType } = body;
  if (typeof type !== 'string' || !ADMIN_EXPENSE_TYPES.includes(type)) return { error: 'Select an expense type to save a draft' };

  const text = (v: unknown, max = 255): string | { error: string } => {
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string') return { error: 'Invalid text value' };
    const t = v.trim();
    return t.length > max ? { error: `Text is too long (max ${max} characters)` } : t;
  };
  const day = (v: unknown, label: string): string | null | { error: string } => {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string' || !DATE_ONLY.test(v) || Number.isNaN(new Date(`${v}T00:00:00Z`).getTime())) return { error: `${label} is not a valid date` };
    return v;
  };

  const loc = text(location);
  const fromLoc = text(fromLocation);
  const toLoc = text(toLocation);
  const other = text(otherType);
  for (const v of [loc, fromLoc, toLoc, other]) if (typeof v !== 'string') return v;
  const start = day(type === 'Hotel' ? checkInDate : date, type === 'Hotel' ? 'Check-in date' : 'Date');
  if (start && typeof start === 'object') return start;
  const end = day(checkOutDate, type === 'Hotel' ? 'Check-out date' : 'Return date');
  if (end && typeof end === 'object') return end;

  const isTicket = type === 'Bus Ticket' || type === 'Train Ticket' || type === 'Flight Ticket';
  return {
    // An 'Other Expense' draft with no label yet is stored under the generic
    // name, which reopens as 'Other Expense' with an empty label to fill in.
    description: type === 'Other Expense' ? ((other as string) || 'Other Expense') : type,
    from: isTicket ? (fromLoc as string) : (loc as string),
    to: isTicket ? (toLoc as string) : '',
    resolvedDate: (start as string | null) || today,
    // Only Hotel and a Flight's return leg use check_out_date — same as resolveExpenseFields.
    checkOut: type === 'Hotel' || type === 'Flight Ticket' ? (end as string | null) : null
  };
}
