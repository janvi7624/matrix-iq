// Regular PO Register — client-safe constants, types and validation (no db
// imports), shared by the screen, the API, the store and the Excel export.

/** Module Manager key (lib/moduleConfigStore.ts) — gates the page and the API. */
export const PO_REGISTER_MODULE_KEY = 'po-register';

export const PO_ORDER_STATUSES = [
  { key: 'pending', label: 'Pending' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'partially_dispatched', label: 'Partially Dispatched' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' }
] as const;
export type PoOrderStatus = (typeof PO_ORDER_STATUSES)[number]['key'];

export const PO_STATUS_LABEL: Record<PoOrderStatus, string> = Object.fromEntries(
  PO_ORDER_STATUSES.map((s) => [s.key, s.label])
) as Record<PoOrderStatus, string>;

/** Statuses where the order is still owed to the customer. */
export const PO_OPEN_STATUSES: PoOrderStatus[] = ['pending', 'in_progress', 'partially_dispatched'];

export interface PoRegisterInput {
  po_date: string; // yyyy-mm-dd
  po_number: string;
  customer_name: string;
  item_description: string;
  po_qty: number | null;
  delivery_date: string | null;
  order_status: PoOrderStatus;
  dispatch_date: string | null;
  dispatch_qty: number | null;
  invoice_number: string;
  invoice_date: string | null;
  remarks: string;
}

export interface PoRegisterRecord extends PoRegisterInput {
  id: string;
  created_by: string | null;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export const EMPTY_PO_REGISTER_INPUT: PoRegisterInput = {
  po_date: '',
  po_number: '',
  customer_name: '',
  item_description: '',
  po_qty: null,
  delivery_date: null,
  order_status: 'pending',
  dispatch_date: null,
  dispatch_qty: null,
  invoice_number: '',
  invoice_date: null,
  remarks: ''
};

/** A delivery date in the past on an order still open. */
export function isPoOverdue(r: Pick<PoRegisterRecord, 'delivery_date' | 'order_status'>, today: string): boolean {
  return !!r.delivery_date && r.delivery_date < today && PO_OPEN_STATUSES.includes(r.order_status);
}

/** Qty still to dispatch (never negative). */
export function poPendingQty(r: Pick<PoRegisterRecord, 'po_qty' | 'dispatch_qty' | 'order_status'>): number {
  if (r.order_status === 'cancelled') return 0;
  return Math.max(0, (Number(r.po_qty) || 0) - (Number(r.dispatch_qty) || 0));
}

// ---------- validation ----------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function optDate(v: unknown, label: string): { ok: true; value: string | null } | { ok: false; error: string } {
  if (v === null || v === undefined || v === '') return { ok: true, value: null };
  if (typeof v !== 'string' || !DATE_RE.test(v) || Number.isNaN(Date.parse(v))) return { ok: false, error: `${label} is not a valid date.` };
  return { ok: true, value: v };
}

function optQty(v: unknown, label: string): { ok: true; value: number | null } | { ok: false; error: string } {
  if (v === null || v === undefined || v === '') return { ok: true, value: null };
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return { ok: false, error: `${label} must be zero or more.` };
  return { ok: true, value: Math.round(n * 100) / 100 };
}

export function validatePoRegisterInput(body: unknown): { ok: true; value: PoRegisterInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Invalid request body.' };
  const b = body as Record<string, unknown>;

  const poDate = optDate(b.po_date, 'PO Date');
  if (!poDate.ok) return poDate;
  if (!poDate.value) return { ok: false, error: 'PO Date is required.' };
  const poNumber = str(b.po_number, 120);
  if (!poNumber) return { ok: false, error: 'PO Number is required.' };
  const customer = str(b.customer_name, 255);
  if (!customer) return { ok: false, error: 'Customer Name is required.' };

  const status = PO_ORDER_STATUSES.some((s) => s.key === b.order_status) ? (b.order_status as PoOrderStatus) : 'pending';

  const poQty = optQty(b.po_qty, 'PO Qty');
  if (!poQty.ok) return poQty;
  const dispatchQty = optQty(b.dispatch_qty, 'Dispatch Qty');
  if (!dispatchQty.ok) return dispatchQty;
  const delivery = optDate(b.delivery_date, 'Delivery Date');
  if (!delivery.ok) return delivery;
  const dispatch = optDate(b.dispatch_date, 'Dispatch Date');
  if (!dispatch.ok) return dispatch;
  const invoice = optDate(b.invoice_date, 'Invoice Date');
  if (!invoice.ok) return invoice;

  if (poQty.value !== null && dispatchQty.value !== null && dispatchQty.value > poQty.value) {
    return { ok: false, error: 'Dispatch Qty cannot be more than PO Qty.' };
  }

  return {
    ok: true,
    value: {
      po_date: poDate.value,
      po_number: poNumber,
      customer_name: customer,
      item_description: str(b.item_description, 4000),
      po_qty: poQty.value,
      delivery_date: delivery.value,
      order_status: status,
      dispatch_date: dispatch.value,
      dispatch_qty: dispatchQty.value,
      invoice_number: str(b.invoice_number, 120),
      invoice_date: invoice.value,
      remarks: str(b.remarks, 4000)
    }
  };
}
