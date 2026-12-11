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

/** One product on a PO — model, qty and its own (editable) rate. */
export interface PoLineItem {
  /** Catalog heading it was picked from, e.g. "AV — Conference"; '' when typed. */
  category: string;
  /** Model number, or the typed item name for "Other". */
  model: string;
  qty: number | null;
  /** Per unit, before GST. Pre-filled from the catalog, editable. */
  rate: number | null;
  /** Printed under the item, e.g. "Warranty 3 Year OEM". */
  note: string;
}

/** How much of one product went out in one shipment. */
export interface PoDispatchItem {
  /** Matches PoLineItem.model on the same PO. */
  model: string;
  qty: number | null;
}

/**
 * One shipment against a PO.
 *
 * A PO is rarely delivered in one go — six products might go out as three
 * now and three ten days later, each with its own courier and tracking
 * number. The old single `dispatch_date` / `dispatch_qty` pair could only
 * hold the LAST of those, so the earlier shipment's date and tracking were
 * overwritten. Those two columns are still written (see poDispatchSummary)
 * because the list, the Excel export and the PDF read them, but they are
 * now DERIVED from this array rather than typed in.
 */
export interface PoDispatch {
  /** Stable id so a row can be edited or removed without reordering. */
  id: string;
  /** yyyy-mm-dd. The day it actually left. */
  date: string;
  /** Courier / transporter AWB or docket number. Free text: formats vary per carrier. */
  tracking_id: string;
  /** Who carried it, e.g. "Blue Dart". Defaults to the PO's dispatched_through. */
  carrier: string;
  /** Per-product quantities in this shipment. */
  items: PoDispatchItem[];
  /** Invoice raised for this shipment, when billed per delivery. */
  invoice_number: string;
  note: string;
}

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
  // ---- Purchase-order document details (all optional; printed on the PDF) ----
  /** Invoice To — full postal address, phone and e-mail, one per line. */
  bill_to_address: string;
  bill_to_gstin: string;
  /** e.g. "Kerala, Code : 32" */
  bill_to_state: string;
  bill_to_contact: string;
  /** Consignee (Ship to). Blank = same as Invoice To. */
  ship_to_address: string;
  ship_to_gstin: string;
  ship_to_state: string;
  reference_no: string;
  payment_terms: string;
  delivery_terms: string;
  dispatched_through: string;
  destination: string;
  other_references: string;
  /** Printed under the item, e.g. "Warranty 3 Year OEM". */
  item_note: string;
  unit_rate: number | null;
  /** e.g. NOS */
  unit: string;
  /** 'igst' | 'cgst_sgst' | '' (no tax line) */
  tax_mode: string;
  tax_percent: number | null;
  customer_pan: string;
  /** Declaration — who to contact about this order. */
  contact_details: string;
  /** Products on this PO. Empty on older rows — they use item_description / po_qty / unit_rate. */
  line_items: PoLineItem[];
  /**
   * Every shipment so far, oldest first. Empty on a PO dispatched before
   * this was added — such a row still shows its old dispatch_date /
   * dispatch_qty, so nothing already recorded disappears.
   */
  dispatches: PoDispatch[];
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
  remarks: '',
  bill_to_address: '',
  bill_to_gstin: '',
  bill_to_state: '',
  bill_to_contact: '',
  ship_to_address: '',
  ship_to_gstin: '',
  ship_to_state: '',
  reference_no: '',
  payment_terms: '',
  delivery_terms: '',
  dispatched_through: '',
  destination: '',
  other_references: '',
  item_note: '',
  unit: 'NOS',
  tax_mode: 'igst',
  customer_pan: '',
  contact_details: '',
  unit_rate: null,
  tax_percent: 18,
  line_items: [],
  dispatches: []
};

/** The PO's products — its line items, or one line built from the legacy single-item columns. */
export function poLines(r: Pick<PoRegisterInput, 'line_items' | 'item_description' | 'po_qty' | 'unit_rate' | 'item_note'>): PoLineItem[] {
  if (Array.isArray(r.line_items) && r.line_items.length) return r.line_items;
  if (!r.item_description && r.po_qty === null) return [];
  return [{ category: '', model: r.item_description.split('\n').map((l) => l.trim()).filter(Boolean).join(', '), qty: r.po_qty, rate: r.unit_rate, note: r.item_note || '' }];
}

/** Qty × rate, then GST, for the PDF and the form preview. */
export function poLineAmount(l: Pick<PoLineItem, 'qty' | 'rate'>): number {
  return Math.round((Number(l.qty) || 0) * (Number(l.rate) || 0) * 100) / 100;
}

export function poAmounts(r: Pick<PoRegisterInput, 'po_qty' | 'unit_rate' | 'tax_mode' | 'tax_percent'> & { line_items?: PoLineItem[] }) {
  const base = r.line_items && r.line_items.length
    ? Math.round(r.line_items.reduce((sum, l) => sum + poLineAmount(l), 0) * 100) / 100
    : Math.round((Number(r.po_qty) || 0) * (Number(r.unit_rate) || 0) * 100) / 100;
  const pct = r.tax_mode === 'igst' || r.tax_mode === 'cgst_sgst' ? Number(r.tax_percent) || 0 : 0;
  const tax = Math.round(base * pct) / 100;
  return { base, tax, total: Math.round((base + tax) * 100) / 100, pct };
}

/** A delivery date in the past on an order still open. */
export function isPoOverdue(r: Pick<PoRegisterRecord, 'delivery_date' | 'order_status'>, today: string): boolean {
  return !!r.delivery_date && r.delivery_date < today && PO_OPEN_STATUSES.includes(r.order_status);
}

/** Qty still to dispatch (never negative). */
export function poPendingQty(r: Pick<PoRegisterRecord, 'po_qty' | 'dispatch_qty' | 'order_status'>): number {
  if (r.order_status === 'cancelled') return 0;
  return Math.max(0, (Number(r.po_qty) || 0) - (Number(r.dispatch_qty) || 0));
}

// ---------- dispatches ----------

const qtyOf = (v: number | null | undefined) => Number(v) || 0;

/** Total units shipped across every dispatch. */
export function poDispatchedQty(dispatches: PoDispatch[]): number {
  const n = dispatches.reduce((sum, d) => sum + d.items.reduce((s, i) => s + qtyOf(i.qty), 0), 0);
  return Math.round(n * 100) / 100;
}

/**
 * How much of each product has shipped, keyed by model.
 *
 * Keyed by model because that is what a dispatch item references and what
 * the user picks in the form. Two lines with the SAME model on one PO are
 * therefore counted together — correct for "ordered 6, shipped 3 then 3",
 * which is the case this exists for.
 */
export function poDeliveredByModel(dispatches: PoDispatch[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const d of dispatches) {
    for (const item of d.items) {
      if (!item.model) continue;
      map.set(item.model, Math.round(((map.get(item.model) ?? 0) + qtyOf(item.qty)) * 100) / 100);
    }
  }
  return map;
}

/** Per product: ordered, delivered and still owed. Drives the progress UI. */
export function poLineProgress(lines: PoLineItem[], dispatches: PoDispatch[]): {
  model: string;
  ordered: number;
  delivered: number;
  pending: number;
}[] {
  const delivered = poDeliveredByModel(dispatches);
  // Several lines may share a model, so ordered qty is summed per model and
  // reported once — otherwise each line would claim the whole delivered qty.
  const ordered = new Map<string, number>();
  for (const l of lines) {
    if (!l.model) continue;
    ordered.set(l.model, (ordered.get(l.model) ?? 0) + qtyOf(l.qty));
  }
  return [...ordered.entries()].map(([model, orderedQty]) => {
    const got = delivered.get(model) ?? 0;
    return { model, ordered: orderedQty, delivered: got, pending: Math.max(0, Math.round((orderedQty - got) * 100) / 100) };
  });
}

/**
 * The status the quantities imply.
 *
 * 'cancelled' is never overridden — a cancelled order with part of it
 * already shipped is still cancelled, and only a person can decide that.
 * A PO with no quantity at all (qty left blank) cannot be judged complete,
 * so it is left alone too.
 */
export function poDerivedStatus(
  current: PoOrderStatus,
  poQty: number | null,
  dispatches: PoDispatch[]
): PoOrderStatus {
  if (current === 'cancelled') return 'cancelled';
  const sent = poDispatchedQty(dispatches);
  const ordered = Number(poQty) || 0;
  if (sent <= 0) return current === 'partially_dispatched' || current === 'completed' ? 'pending' : current;
  if (ordered > 0 && sent >= ordered) return 'completed';
  return 'partially_dispatched';
}

/**
 * The legacy single-dispatch columns, recomputed from the array.
 *
 * dispatch_date is the LATEST shipment (what "when did it last move?" means
 * in the register), and invoice_number falls back to the PO's own when no
 * shipment carried one, so an existing single-invoice PO is unaffected.
 */
export function poDispatchSummary(dispatches: PoDispatch[]): {
  dispatch_date: string | null;
  dispatch_qty: number | null;
  latest_tracking_id: string;
} {
  if (!dispatches.length) return { dispatch_date: null, dispatch_qty: null, latest_tracking_id: '' };
  const dated = dispatches.filter((d) => !!d.date).sort((a, b) => a.date.localeCompare(b.date));
  const latest = dated[dated.length - 1];
  return {
    dispatch_date: latest ? latest.date : null,
    dispatch_qty: poDispatchedQty(dispatches),
    latest_tracking_id: latest ? latest.tracking_id : ''
  };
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

  const rate = optQty(b.unit_rate, 'Rate');
  if (!rate.ok) return rate;
  const taxPct = optQty(b.tax_percent, 'GST %');
  if (!taxPct.ok) return taxPct;
  if (taxPct.value !== null && taxPct.value > 100) return { ok: false, error: 'GST % cannot be more than 100.' };
  const gstin = (v: unknown) => str(v, 20).toUpperCase();

  // Line items: each product with its own qty and rate.
  const rawLines = Array.isArray(b.line_items) ? b.line_items.slice(0, 50) : [];
  const lines: PoLineItem[] = [];
  for (const [i, raw] of rawLines.entries()) {
    if (!raw || typeof raw !== 'object') continue;
    const l = raw as Record<string, unknown>;
    const model = str(l.model, 500);
    if (!model) continue;
    const q = optQty(l.qty, `Qty on line ${i + 1}`);
    if (!q.ok) return q;
    const rt = optQty(l.rate, `Rate on line ${i + 1}`);
    if (!rt.ok) return rt;
    lines.push({ category: str(l.category, 120), model, qty: q.value, rate: rt.value, note: str(l.note, 500) });
  }
  if (lines.length) {
    // The summary columns follow the lines, so the list / Excel / older code read the same totals.
    poQty.value = lines.reduce<number | null>((sum, l) => (l.qty === null ? sum : (sum ?? 0) + l.qty), null);
  }

  // Dispatches: one entry per shipment, each with its own date and tracking.
  const rawDispatches = Array.isArray(b.dispatches) ? b.dispatches.slice(0, 100) : [];
  const dispatches: PoDispatch[] = [];
  for (const [i, raw] of rawDispatches.entries()) {
    if (!raw || typeof raw !== 'object') continue;
    const d = raw as Record<string, unknown>;
    const date = optDate(d.date, `Dispatch ${i + 1} date`);
    if (!date.ok) return date;
    if (!date.value) return { ok: false, error: `Dispatch ${i + 1} needs a dispatch date.` };
    const rawItems = Array.isArray(d.items) ? d.items.slice(0, 50) : [];
    const items: PoDispatchItem[] = [];
    for (const rawItem of rawItems) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const it = rawItem as Record<string, unknown>;
      const model = str(it.model, 500);
      if (!model) continue;
      const q = optQty(it.qty, `Qty for ${model} in dispatch ${i + 1}`);
      if (!q.ok) return q;
      // A zero-qty row means "nothing of this product went in this
      // shipment", which is the form's default for every unshipped line —
      // storing them all would bloat the row for no gain.
      if (!q.value) continue;
      items.push({ model, qty: q.value });
    }
    if (!items.length) return { ok: false, error: `Dispatch ${i + 1} has no quantities — enter how much of each product went out.` };
    dispatches.push({
      id: str(d.id, 64) || `d${i + 1}-${date.value}`,
      date: date.value,
      tracking_id: str(d.tracking_id, 120),
      carrier: str(d.carrier, 255),
      items,
      invoice_number: str(d.invoice_number, 120),
      note: str(d.note, 500)
    });
  }
  dispatches.sort((a, b2) => a.date.localeCompare(b2.date));

  // Dispatches, when present, are the source of truth: the single
  // dispatch_date / dispatch_qty columns are recomputed from them so the
  // list, Excel export and PDF cannot disagree with the shipment history.
  let effectiveStatus = status;
  if (dispatches.length) {
    const summary = poDispatchSummary(dispatches);
    dispatch.value = summary.dispatch_date;
    dispatchQty.value = summary.dispatch_qty;
    effectiveStatus = poDerivedStatus(status, poQty.value, dispatches);
    if (poQty.value !== null && summary.dispatch_qty !== null && summary.dispatch_qty > poQty.value) {
      return { ok: false, error: `Dispatched qty (${summary.dispatch_qty}) is more than the PO qty (${poQty.value}).` };
    }
  }

  if (poQty.value !== null && dispatchQty.value !== null && dispatchQty.value > poQty.value) {
    return { ok: false, error: 'Dispatch Qty cannot be more than PO Qty.' };
  }

  return {
    ok: true,
    value: {
      po_date: poDate.value,
      po_number: poNumber,
      customer_name: customer,
      item_description: lines.length ? lines.map((l) => l.model).join('\n') : str(b.item_description, 4000),
      po_qty: poQty.value,
      delivery_date: delivery.value,
      order_status: effectiveStatus,
      dispatch_date: dispatch.value,
      dispatch_qty: dispatchQty.value,
      invoice_number: str(b.invoice_number, 120),
      invoice_date: invoice.value,
      remarks: str(b.remarks, 4000),
      bill_to_address: str(b.bill_to_address, 2000),
      bill_to_gstin: gstin(b.bill_to_gstin),
      bill_to_state: str(b.bill_to_state, 120),
      bill_to_contact: str(b.bill_to_contact, 255),
      ship_to_address: str(b.ship_to_address, 2000),
      ship_to_gstin: gstin(b.ship_to_gstin),
      ship_to_state: str(b.ship_to_state, 120),
      reference_no: str(b.reference_no, 120),
      payment_terms: str(b.payment_terms, 255),
      delivery_terms: str(b.delivery_terms, 255),
      dispatched_through: str(b.dispatched_through, 255),
      destination: str(b.destination, 255),
      other_references: str(b.other_references, 255),
      item_note: lines.length === 1 ? lines[0].note : lines.length ? '' : str(b.item_note, 500),
      unit_rate: lines.length === 1 ? lines[0].rate : lines.length ? null : rate.value,
      unit: str(b.unit, 20) || 'NOS',
      tax_mode: b.tax_mode === 'cgst_sgst' || b.tax_mode === '' ? b.tax_mode : 'igst',
      tax_percent: taxPct.value,
      customer_pan: str(b.customer_pan, 20).toUpperCase(),
      contact_details: str(b.contact_details, 1000),
      line_items: lines,
      dispatches
    }
  };
}

// ---------- GSTIN helpers (auto-fill) ----------

/** GST state codes → state name (first two digits of a GSTIN). */
export const GST_STATES: Record<string, string> = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory'
};

/** NANTA's own state — a buyer here is billed CGST + SGST, anyone else IGST. */
export const SUPPLIER_STATE_CODE = '24';

const GSTIN_RE = /^(\d{2})([A-Z]{5}\d{4}[A-Z])[A-Z0-9]Z[A-Z0-9]$/;

/** What a valid GSTIN tells us: state ("Kerala, Code : 32"), PAN, and the GST type. */
export function parseGstin(gstin: string): { state: string; pan: string; taxMode: 'igst' | 'cgst_sgst' } | null {
  const m = gstin.trim().toUpperCase().match(GSTIN_RE);
  if (!m || !GST_STATES[m[1]]) return null;
  return { state: `${GST_STATES[m[1]]}, Code : ${m[1]}`, pan: m[2], taxMode: m[1] === SUPPLIER_STATE_CODE ? 'cgst_sgst' : 'igst' };
}
