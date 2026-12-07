'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Eye, FileDown, Pencil, Plus, Trash2, ClipboardList } from 'lucide-react';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import SegmentedToggle from './ui/SegmentedToggle';
import StatTile from './ui/StatTile';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import SearchInput from './ui/SearchInput';
import Select from './ui/Select';
import Input from './ui/Input';
import Textarea from './ui/Textarea';
import { Field } from './ui/Field';
import FilterBar from './ui/FilterBar';
import Dropdown from './ui/Dropdown';
import PageBackButton from './ui/PageBackButton';
import RowActions from './ui/RowActions';
import EmptyState from './ui/EmptyState';
import { SkeletonTable } from './ui/Skeleton';
import { ClearFiltersButton, DateRange, DateRangeFilter, RefreshButton, inDateRange } from './ui/ListControls';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import {
  EMPTY_PO_REGISTER_INPUT,
  PO_ORDER_STATUSES,
  PO_OPEN_STATUSES,
  PO_STATUS_LABEL,
  PoOrderStatus,
  PoRegisterInput,
  PoRegisterRecord,
  isPoOverdue,
  poPendingQty,
  poAmounts,
  poLines,
  parseGstin
} from '@/lib/poRegisterShared';
import { exportPoRegisterXlsx } from '@/lib/poRegisterXlsx';
import { downloadPoRegisterPdf } from '@/lib/poRegisterPdf';
import { useOrgBranding } from '@/lib/shellDataStore';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { PO_DEPARTMENTS, PoProductOption, buildPoProductOptions } from '@/lib/poRegisterProducts';
import { fetchCached, OPTIONS_TTL_MS } from '@/lib/fetchCached';
import type { CatalogOverrideRow } from '@/lib/catalogOverrides';
import historyStyles from './quotationHistory.module.css';
import styles from './poRegister.module.css';

type Row = PoRegisterRecord & { can_delete: boolean };
type View = 'overview' | 'list';
/** Status filter: a status, '' for all, or 'open' / 'overdue' from the overview tiles. */
type StatusFilter = PoOrderStatus | '' | 'open' | 'overdue';

const UPCOMING_DAYS = 14;
/** Item dropdown value for "not in the catalog — type it". */
const CUSTOM_ITEM = '__custom__';

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatQty(n: number | null): string {
  return n === null || n === undefined ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

/** Item / Description in a table cell: the first two items, then "+N more" (full list on hover). */
function ItemsCell({ text }: { text: string }) {
  const items = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!items.length) return <>—</>;
  const shown = items.slice(0, 2);
  const rest = items.length - shown.length;
  return (
    <span className={styles.items} title={items.join('\n')}>
      {shown.map((item, i) => <span key={i} className={styles.itemLine}>{item}</span>)}
      {rest > 0 && <span className={styles.moreChip}>+{rest} more</span>}
    </span>
  );
}

function StatusPill({ status }: { status: PoOrderStatus }) {
  return <span className={`${styles.status} ${styles[`st_${status}`] || ''}`}>{PO_STATUS_LABEL[status] || status}</span>;
}

// ---------- create / edit form (full page, like New Marketing Request) ----------

type FormState = Record<Exclude<keyof PoRegisterInput, 'line_items'>, string>;

/** Row keys for the product list (React keys only). */
let lineSeq = 1;
const nextLineKey = () => lineSeq++;

/** One product row in the form — strings while editing. */
interface LineDraft {
  key: number;
  category: string;
  model: string;
  qty: string;
  rate: string;
  note: string;
}

function toForm(r: PoRegisterInput): FormState {
  return {
    po_date: r.po_date || '',
    po_number: r.po_number,
    customer_name: r.customer_name,
    item_description: r.item_description,
    po_qty: r.po_qty === null ? '' : String(r.po_qty),
    delivery_date: r.delivery_date || '',
    order_status: r.order_status,
    dispatch_date: r.dispatch_date || '',
    dispatch_qty: r.dispatch_qty === null ? '' : String(r.dispatch_qty),
    invoice_number: r.invoice_number,
    invoice_date: r.invoice_date || '',
    remarks: r.remarks,
    bill_to_address: r.bill_to_address ?? '',
    bill_to_gstin: r.bill_to_gstin ?? '',
    bill_to_state: r.bill_to_state ?? '',
    bill_to_contact: r.bill_to_contact ?? '',
    ship_to_address: r.ship_to_address ?? '',
    ship_to_gstin: r.ship_to_gstin ?? '',
    ship_to_state: r.ship_to_state ?? '',
    reference_no: r.reference_no ?? '',
    payment_terms: r.payment_terms ?? '',
    delivery_terms: r.delivery_terms ?? '',
    dispatched_through: r.dispatched_through ?? '',
    destination: r.destination ?? '',
    other_references: r.other_references ?? '',
    item_note: r.item_note ?? '',
    unit: r.unit ?? '',
    tax_mode: r.tax_mode ?? '',
    customer_pan: r.customer_pan ?? '',
    contact_details: r.contact_details ?? '',
    unit_rate: r.unit_rate === null || r.unit_rate === undefined ? '' : String(r.unit_rate),
    tax_percent: r.tax_percent === null || r.tax_percent === undefined ? '' : String(r.tax_percent)
  };
}

/** "AV — LED" under the AV heading reads as just "LED". */
function categoryLabel(group: string, department: string): string {
  const prefix = `${department} — `;
  return group.startsWith(prefix) ? group.slice(prefix.length) : group;
}

function PoRegisterForm({
  record,
  products,
  productsLoading,
  onCancel,
  onSaved,
  previous
}: {
  /** Earlier POs — a repeat customer's billing details are copied from their last PO. */
  previous: Row[];
  record: Row | null;
  products: PoProductOption[];
  productsLoading: boolean;
  onCancel: () => void;
  onSaved: (row: Row) => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState<FormState>(() => toForm(record ?? { ...EMPTY_PO_REGISTER_INPUT, po_date: todayIso() }));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Consignee is usually the buyer itself — only typed when it differs.
  const [shipDifferent, setShipDifferent] = useState(() => !!record?.ship_to_address);
  // ---- Products: one row per product, each with its own qty and rate ----
  const [lines, setLines] = useState<LineDraft[]>(() => {
    const existing = record ? poLines(record) : [];
    const known = (m: string) => products.find((p) => p.model === m || p.name === m);
    const rows = existing.map((l) => {
      const hit = known(l.model);
      return {
        key: nextLineKey(),
        category: l.category || (hit ? hit.group : l.model ? CUSTOM_ITEM : ''),
        model: hit ? hit.model : l.model,
        qty: l.qty === null ? '' : String(l.qty),
        rate: l.rate === null ? '' : String(l.rate),
        note: l.note || ''
      };
    });
    return rows.length ? rows : [{ key: nextLineKey(), category: '', model: '', qty: '', rate: '', note: '' }];
  });
  const lineNumbers = lines.map((l) => ({ qty: l.qty === '' ? null : Number(l.qty), rate: l.rate === '' ? null : Number(l.rate) }));
  const totalQty = lineNumbers.reduce((s2, l) => s2 + (l.qty || 0), 0);
  const amounts = poAmounts({
    po_qty: null,
    unit_rate: null,
    line_items: lineNumbers.map((l) => ({ category: '', model: 'x', note: '', ...l })),
    tax_mode: form.tax_mode,
    tax_percent: form.tax_percent === '' ? null : Number(form.tax_percent)
  });
  function updateLine(key: number, patch: Partial<LineDraft>) {
    setLines((cur) => cur.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }
  function pickModel(key: number, model: string) {
    const p = products.find((x) => x.model === model);
    // Price comes pre-filled from the catalog and stays editable.
    updateLine(key, { model, ...(p?.price ? { rate: String(p.price) } : {}) });
  }
  function addLine() {
    setLines((cur) => [...cur, { key: nextLineKey(), category: cur[cur.length - 1]?.category || '', model: '', qty: '', rate: '', note: '' }]);
  }
  function removeLine(key: number) {
    setLines((cur) => (cur.length > 1 ? cur.filter((l) => l.key !== key) : cur.map(() => ({ key: nextLineKey(), category: '', model: '', qty: '', rate: '', note: '' }))));
  }
  const money = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const departmentsWithCats = useMemo(
    () =>
      PO_DEPARTMENTS.map((department) => ({
        department,
        groups: [...new Set(products.filter((p) => p.department === department).map((p) => p.group))]
      })).filter((d) => d.groups.length),
    [products]
  );
  const productsIn = (group: string) => products.filter((p) => p.group === group).sort((x, y) => x.model.localeCompare(y.model));

  const set = (key: keyof FormState) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  // ---- Auto-fill ----
  // 1. GSTIN → state & code, PAN and GST type (a GSTIN carries all three).
  function setGstin(value: string) {
    const v = value.toUpperCase();
    const info = parseGstin(v);
    setForm((f) => ({
      ...f,
      bill_to_gstin: v,
      ...(info ? { bill_to_state: info.state, customer_pan: f.customer_pan || info.pan, tax_mode: info.taxMode } : {})
    }));
  }
  // 2. A customer we have billed before → their address, GSTIN, PAN, contact
  //    and usual terms from the latest PO, filling only fields still empty.
  const [autoFilledFrom, setAutoFilledFrom] = useState('');
  function fillFromPrevious(name: string) {
    if (record) return;
    const key = name.trim().toLowerCase();
    if (!key) return;
    const last = [...previous]
      .filter((p) => p.customer_name.trim().toLowerCase() === key && p.bill_to_address)
      .sort((a, b) => (b.po_date || '').localeCompare(a.po_date || ''))[0];
    if (!last) return;
    const keys = ['bill_to_address', 'bill_to_gstin', 'bill_to_state', 'customer_pan', 'contact_details', 'payment_terms', 'delivery_terms', 'dispatched_through', 'destination', 'tax_mode'] as const;
    setForm((f) => {
      const next = { ...f };
      keys.forEach((k) => {
        if (!next[k] && last[k]) next[k] = String(last[k]);
      });
      return next;
    });
    setAutoFilledFrom(last.po_number);
  }
  const gstInfo = parseGstin(form.bill_to_gstin);

  // Entering a dispatch qty moves an open order along by itself — Partially
  // Dispatched below the PO qty, Completed at it. Still editable afterwards.
  function setDispatchQty(value: string) {
    setForm((f) => {
      const next = { ...f, dispatch_qty: value };
      const po = totalQty || Number(f.po_qty);
      const sent = Number(value);
      if (value !== '' && po > 0 && sent > 0 && f.order_status !== 'cancelled') {
        next.order_status = sent >= po ? 'completed' : 'partially_dispatched';
      }
      return next;
    });
  }

  async function handleSave() {
    setError('');
    if (!form.po_date || !form.po_number.trim() || !form.customer_name.trim()) {
      setError('PO Date, PO Number and Customer Name are required.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(record ? `/api/po-register/${record.id}` : '/api/po-register', {
        method: record ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          line_items: lines
            .filter((l) => l.model.trim())
            .map((l) => ({ category: l.category === CUSTOM_ITEM ? '' : l.category, model: l.model.trim(), qty: l.qty, rate: l.rate, note: l.note })),
          ...(shipDifferent ? {} : { ship_to_address: '', ship_to_gstin: '', ship_to_state: '' })
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error || `Could not save (${res.status})`);
        return;
      }
      toast.success(record ? 'PO updated' : 'PO added to the register');
      onSaved(data as Row);
    } catch {
      setError('Network error — please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={historyStyles.wizardCard}>
      <h2 className={historyStyles.wizardCardTitle}>
        <ClipboardList size={22} /> {record ? `Edit PO ${record.po_number}` : 'New PO'}
      </h2>
      <div className={historyStyles.wizardCardHint}>
        Only PO Date, PO Number and Customer Name are needed now — dispatch and invoice details can be filled in later.
      </div>

      <div className={styles.formSection}>Order</div>
      <div className={styles.formGrid}>
        <Field label="PO Date *" htmlFor="po-date">
          <Input id="po-date" type="date" value={form.po_date} onChange={(e) => set('po_date')(e.target.value)} />
        </Field>
        <Field label="PO Number *" htmlFor="po-number">
          <Input id="po-number" value={form.po_number} maxLength={120} onChange={(e) => set('po_number')(e.target.value)} placeholder="e.g. PO/2026/0142" />
        </Field>
        <Field label="Customer Name *" htmlFor="po-customer" className={styles.span2}>
          <Input
            id="po-customer"
            value={form.customer_name}
            maxLength={255}
            list="po-customer-list"
            onChange={(e) => set('customer_name')(e.target.value)}
            onBlur={(e) => fillFromPrevious(e.target.value)}
          />
          <datalist id="po-customer-list">
            {[...new Set(previous.map((p) => p.customer_name))].map((n) => <option key={n} value={n} />)}
          </datalist>
          {autoFilledFrom && <span className={styles.fieldHint}>Billing details copied from PO {autoFilledFrom} — check and edit if anything changed.</span>}
        </Field>
        <Field label="Delivery Date" htmlFor="po-delivery">
          <Input id="po-delivery" type="date" value={form.delivery_date} onChange={(e) => set('delivery_date')(e.target.value)} />
        </Field>
        <Field label="Order Status">
          <Select value={form.order_status} onChange={(e) => set('order_status')(e.target.value)}>
            {PO_ORDER_STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </Select>
        </Field>
      </div>

      <div className={styles.formSection}>Products</div>
      <div className={styles.lines}>
        {lines.map((l, i) => {
          const custom = l.category === CUSTOM_ITEM;
          const picked = products.find((p) => p.model === l.model);
          const amount = (Number(l.qty) || 0) * (Number(l.rate) || 0);
          return (
            <div key={l.key} className={styles.lineCard}>
              <div className={styles.lineHead}>
                <span className={styles.lineNo}>{i + 1}</span>
                <strong>Product {i + 1}</strong>
                {amount > 0 && <span className={styles.lineAmount}>{money(amount)}</span>}
                <CommonButton variant="ghost" size="sm" iconOnly leadingIcon={<Trash2 />} aria-label={`Remove product ${i + 1}`} title="Remove" onClick={() => removeLine(l.key)} />
              </div>
              <div className={styles.lineGrid}>
                <Field label="Category">
                  <Select value={l.category} disabled={productsLoading} onChange={(e) => updateLine(l.key, { category: e.target.value, model: '', rate: '' })}>
                    <option value="">{productsLoading ? 'Loading…' : 'Select category'}</option>
                    {departmentsWithCats.map((d) => (
                      <optgroup key={d.department} label={d.department}>
                        {d.groups.map((g) => <option key={g} value={g}>{categoryLabel(g, d.department)}</option>)}
                      </optgroup>
                    ))}
                    <option value={CUSTOM_ITEM}>Other — not in the catalog</option>
                  </Select>
                </Field>
                <Field label="Model no.">
                  {custom ? (
                    <Input value={l.model} maxLength={500} onChange={(e) => updateLine(l.key, { model: e.target.value })} placeholder="Model or item name" />
                  ) : (
                    <Select value={l.model} searchable disabled={!l.category} aria-label={`Model for product ${i + 1}`} onChange={(e) => pickModel(l.key, e.target.value)}>
                      <option value="">{l.category ? 'Search or select…' : 'Select category first'}</option>
                      {productsIn(l.category).map((p) => <option key={p.model} value={p.model}>{p.model}</option>)}
                    </Select>
                  )}
                </Field>
                <Field label="Qty">
                  <Input type="number" min={0} step="any" value={l.qty} onChange={(e) => updateLine(l.key, { qty: e.target.value })} placeholder="0" />
                </Field>
                <Field label="Price per unit (₹)">
                  <Input type="number" min={0} step="any" value={l.rate} onChange={(e) => updateLine(l.key, { rate: e.target.value })} placeholder="Before GST" />
                </Field>
              </div>
              <div className={styles.lineFoot}>
                <Input value={l.note} maxLength={500} onChange={(e) => updateLine(l.key, { note: e.target.value })} placeholder="Note printed under this item (optional), e.g. Warranty 3 Year OEM" aria-label={`Note for product ${i + 1}`} />
                {picked && (
                  <span className={styles.fieldHint}>
                    {picked.name !== picked.model ? `${picked.name} · ` : ''}
                    {picked.price ? `Catalog price ₹${picked.price.toLocaleString('en-IN')} pre-filled — edit if the deal differs.` : 'No catalog price — enter the price.'}
                  </span>
                )}
              </div>
            </div>
          );
        })}
        <CommonButton variant="secondary" leadingIcon={<Plus />} onClick={addLine}>Add another product</CommonButton>
      </div>

      <div className={styles.formSection}>Customer &amp; billing (Invoice To)</div>
      <div className={styles.formGrid}>
        <Field label="Billing address" htmlFor="po-bill-address" className={styles.span2}>
          <Textarea
            id="po-bill-address"
            rows={5}
            value={form.bill_to_address}
            onChange={(e) => set('bill_to_address')(e.target.value)}
            placeholder={'Old No-356, EP VIII/374, Kareepra Road\nEzhukone, Kollam - 691505\nPh. 0474 2483050 · Mob. 99958 57343\nE-mail: admin@example.com'}
          />
          <span className={styles.fieldHint}>Full postal address with PIN code. Add phone and e-mail on the last lines.</span>
        </Field>
        <div className={`${styles.span2} ${styles.stack}`}>
          <Field label="GSTIN / UIN" htmlFor="po-bill-gstin">
            <Input id="po-bill-gstin" value={form.bill_to_gstin} maxLength={20} onChange={(e) => setGstin(e.target.value)} placeholder="e.g. 32ABCDE1234F1Z5" />
            {form.bill_to_gstin && (
              <span className={gstInfo ? styles.fieldOk : styles.fieldWarn}>
                {gstInfo ? `✓ ${gstInfo.state} · ${gstInfo.taxMode === 'igst' ? 'IGST applies' : 'CGST + SGST applies'}` : 'Check the GSTIN — 15 characters, e.g. 32EHYPP1615M1ZR'}
              </span>
            )}
          </Field>
          <Field label="State & code" htmlFor="po-bill-state">
            <Input id="po-bill-state" value={form.bill_to_state} maxLength={120} onChange={(e) => set('bill_to_state')(e.target.value)} placeholder="e.g. Kerala, Code : 32" />
          </Field>
          <Field label="Company PAN" htmlFor="po-pan">
            <Input id="po-pan" value={form.customer_pan} maxLength={20} onChange={(e) => set('customer_pan')(e.target.value.toUpperCase())} placeholder="e.g. ABCDE1234F" />
          </Field>
        </div>
      </div>
      <label className={styles.checkRow}>
        <input type="checkbox" checked={shipDifferent} onChange={(e) => setShipDifferent(e.target.checked)} />
        Ship to a different address (Consignee)
      </label>
      {shipDifferent && (
        <div className={styles.formGrid}>
          <Field label="Shipping address (Consignee)" htmlFor="po-ship-address" className={styles.span2}>
            <Textarea id="po-ship-address" rows={5} value={form.ship_to_address} onChange={(e) => set('ship_to_address')(e.target.value)} placeholder="Delivery address with PIN, contact phone" />
          </Field>
          <div className={`${styles.span2} ${styles.stack}`}>
            <Field label="Consignee GSTIN / UIN" htmlFor="po-ship-gstin">
              <Input id="po-ship-gstin" value={form.ship_to_gstin} maxLength={20} onChange={(e) => set('ship_to_gstin')(e.target.value.toUpperCase())} />
            </Field>
            <Field label="Consignee state & code" htmlFor="po-ship-state">
              <Input id="po-ship-state" value={form.ship_to_state} maxLength={120} onChange={(e) => set('ship_to_state')(e.target.value)} />
            </Field>
          </div>
        </div>
      )}

      <div className={styles.formSection}>Order terms</div>
      <div className={styles.formGrid}>
        <Field label="Reference No." htmlFor="po-ref">
          <Input id="po-ref" value={form.reference_no} maxLength={120} onChange={(e) => set('reference_no')(e.target.value)} placeholder="Defaults to PO Number" />
        </Field>
        <Field label="Mode / terms of payment" htmlFor="po-pay">
          <Input id="po-pay" value={form.payment_terms} onChange={(e) => set('payment_terms')(e.target.value)} placeholder="e.g. Advance" />
        </Field>
        <Field label="Terms of delivery" htmlFor="po-dterms">
          <Input id="po-dterms" value={form.delivery_terms} onChange={(e) => set('delivery_terms')(e.target.value)} placeholder="e.g. 100% Advance" />
        </Field>
        <Field label="Other references" htmlFor="po-other">
          <Input id="po-other" value={form.other_references} onChange={(e) => set('other_references')(e.target.value)} placeholder="e.g. sales person" />
        </Field>
        <Field label="Dispatched through" htmlFor="po-via">
          <Input id="po-via" value={form.dispatched_through} onChange={(e) => set('dispatched_through')(e.target.value)} placeholder="e.g. Courier" />
        </Field>
        <Field label="Destination" htmlFor="po-dest">
          <Input id="po-dest" value={form.destination} onChange={(e) => set('destination')(e.target.value)} placeholder="e.g. Door Delivery" />
        </Field>
        <Field label="Contact for queries" htmlFor="po-contact" className={styles.span2}>
          <Input id="po-contact" value={form.contact_details} onChange={(e) => set('contact_details')(e.target.value)} placeholder="e.g. Mr. Saresh Kanth · 99958 57343 · name@example.com" />
        </Field>
      </div>

      <div className={styles.formSection}>Pricing</div>
      <div className={styles.formGrid}>
        <Field label="Unit" htmlFor="po-unit">
          <Input id="po-unit" value={form.unit} maxLength={20} onChange={(e) => set('unit')(e.target.value.toUpperCase())} placeholder="NOS" />
        </Field>
        <Field label="GST type">
          <Select value={form.tax_mode} onChange={(e) => set('tax_mode')(e.target.value)}>
            <option value="igst">IGST (other state)</option>
            <option value="cgst_sgst">CGST + SGST (Gujarat)</option>
            <option value="">No GST line</option>
          </Select>
        </Field>
        <Field label="GST %" htmlFor="po-gst">
          <Input id="po-gst" type="number" min={0} max={100} step="any" value={form.tax_percent} disabled={!form.tax_mode} onChange={(e) => set('tax_percent')(e.target.value)} />
        </Field>
        <div className={`${styles.span2} ${styles.amountBox}`} aria-live="polite">
          <span>{lines.filter((l) => l.model).length} product(s) · Qty <b>{totalQty.toLocaleString('en-IN')}</b></span>
          <span>Amount <b>{money(amounts.base)}</b></span>
          <span>{form.tax_mode ? `GST ${amounts.pct}%` : 'GST'} <b>{money(amounts.tax)}</b></span>
          <span className={styles.amountTotal}>Total <b>{money(amounts.total)}</b></span>
        </div>
      </div>

      <div className={styles.formSection}>Dispatch</div>
      <div className={styles.formGrid}>
        <Field label="Dispatch Date" htmlFor="po-dispatch-date">
          <Input id="po-dispatch-date" type="date" value={form.dispatch_date} onChange={(e) => set('dispatch_date')(e.target.value)} />
        </Field>
        <Field label="Dispatch Qty" htmlFor="po-dispatch-qty">
          <Input id="po-dispatch-qty" type="number" min={0} step="any" value={form.dispatch_qty} onChange={(e) => setDispatchQty(e.target.value)} />
        </Field>
      </div>

      <div className={styles.formSection}>Invoice</div>
      <div className={styles.formGrid}>
        <Field label="Invoice Number" htmlFor="po-invoice-number">
          <Input id="po-invoice-number" value={form.invoice_number} maxLength={120} onChange={(e) => set('invoice_number')(e.target.value)} />
        </Field>
        <Field label="Invoice Date" htmlFor="po-invoice-date">
          <Input id="po-invoice-date" type="date" value={form.invoice_date} onChange={(e) => set('invoice_date')(e.target.value)} />
        </Field>
      </div>

      <div className={styles.formSection}>Remarks</div>
      <Textarea id="po-remarks" aria-label="Remarks" rows={3} value={form.remarks} onChange={(e) => set('remarks')(e.target.value)} />

      {error && <div className={styles.formError} role="alert">{error}</div>}

      <div className={`${historyStyles.wizardNav} ${styles.formActions}`}>
        <CommonButton variant="outlined" size="lg" onClick={onCancel} disabled={saving}>Cancel</CommonButton>
        <CommonButton variant="primary" size="lg" loading={saving} loadingLabel="Saving…" onClick={handleSave}>
          {record ? 'Save changes' : 'Add PO'}
        </CommonButton>
      </div>
    </div>
  );
}

// ---------- view (full page, opened by clicking a row) ----------

function DetailField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className={styles.detailField}>
      <dt className={styles.detailLabel}>{label}</dt>
      <dd className={styles.detailValue}>{children}</dd>
    </div>
  );
}

function PoRegisterDetail({ record, srNo, today, downloading, onDownload, onEdit, onDelete }: { record: Row; srNo: number | undefined; today: string; downloading: boolean; onDownload: () => void; onEdit: () => void; onDelete: () => void }) {
  const items = record.item_description.split('\n').map((l) => l.trim()).filter(Boolean);
  const poQty = Number(record.po_qty) || 0;
  const sent = Number(record.dispatch_qty) || 0;
  const pct = poQty > 0 ? Math.min(100, Math.round((sent / poQty) * 100)) : 0;
  const overdue = isPoOverdue(record, today);
  return (
    <>
      <section className={`${styles.panel} ${styles.detailHead}`}>
        <div className={styles.detailTitleRow}>
          <div className={styles.miniMain}>
            <div className={styles.detailKicker}>PO{srNo ? ` · Sr No ${srNo}` : ''}</div>
            <h2 className={styles.detailTitle}>{record.po_number}</h2>
            <div className={styles.detailSub}>{record.customer_name}</div>
          </div>
          <div className={styles.topActions}>
            <CommonButton variant="secondary" size="md" leadingIcon={<FileDown />} onClick={onDownload} loading={downloading} loadingLabel="Preparing…">Download PDF</CommonButton>
            <CommonButton variant="secondary" size="md" leadingIcon={<Pencil />} onClick={onEdit}>Edit</CommonButton>
            {record.can_delete && (
              <CommonButton variant="destructive" size="md" leadingIcon={<Trash2 />} onClick={onDelete}>Delete</CommonButton>
            )}
          </div>
        </div>
        <div className={styles.detailBadges}>
          <StatusPill status={record.order_status} />
          {overdue && <span className={`${styles.status} ${styles.overdueBadge}`}>Delivery overdue</span>}
        </div>
        {poQty > 0 && record.order_status !== 'cancelled' && (
          <div className={styles.detailProgress}>
            <span>{formatQty(sent)} of {formatQty(poQty)} dispatched · {formatQty(poPendingQty(record))} pending</span>
            <span className={`${styles.bar} ${styles.barWide}`} aria-hidden="true"><span className={styles.barFill} style={{ width: `${pct}%` }} /></span>
          </div>
        )}
      </section>

      <div className={styles.panels}>
        <section className={styles.panel}>
          <div className={styles.panelHead}><h3 className={styles.panelTitle}>Order</h3></div>
          <dl className={styles.detailGrid}>
            <DetailField label="PO Date">{formatDate(record.po_date)}</DetailField>
            <DetailField label="PO Number">{record.po_number}</DetailField>
            <DetailField label="Customer Name">{record.customer_name}</DetailField>
            <DetailField label="PO Qty">{formatQty(record.po_qty)}</DetailField>
            <DetailField label="Delivery Date">
              {formatDate(record.delivery_date)}
              {overdue && <span className={styles.overdueTag}>Overdue</span>}
            </DetailField>
            <DetailField label="Order Status"><StatusPill status={record.order_status} /></DetailField>
          </dl>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <h3 className={styles.panelTitle}>Item / Description</h3>
            <span className={styles.panelMeta}>{items.length} item{items.length === 1 ? '' : 's'}</span>
          </div>
          {items.length ? (
            <ul className={styles.miniList}>
              {items.map((item, i) => (
                <li key={i} className={styles.miniItem}><span className={styles.detailItem}>{item}</span></li>
              ))}
            </ul>
          ) : (
            <div className={styles.panelEmpty}>No items recorded.</div>
          )}
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHead}><h3 className={styles.panelTitle}>Dispatch & Invoice</h3></div>
          <dl className={styles.detailGrid}>
            <DetailField label="Dispatch Date">{formatDate(record.dispatch_date)}</DetailField>
            <DetailField label="Dispatch Qty">{formatQty(record.dispatch_qty)}</DetailField>
            <DetailField label="Invoice Number">{record.invoice_number || '—'}</DetailField>
            <DetailField label="Invoice Date">{formatDate(record.invoice_date)}</DetailField>
          </dl>
        </section>
      </div>

      <section className={`${styles.panel} ${styles.detailBlock}`}>
        <div className={styles.panelHead}><h3 className={styles.panelTitle}>Remarks</h3></div>
        <p className={styles.detailRemarks}>{record.remarks || '—'}</p>
        <div className={styles.detailMeta}>
          Added by {record.created_by_name || '—'} on {formatDate(record.created_at.slice(0, 10))}
          {record.updated_at && record.updated_at !== record.created_at ? ` · last updated ${formatDate(record.updated_at.slice(0, 10))}` : ''}
        </div>
      </section>
    </>
  );
}

// ---------- page ----------

export default function PoRegisterView({ currentUserName = '' }: { currentUserName?: string }) {
  // The organization's logo/letterhead for the PO PDF and the register Excel.
  const branding = useOrgBranding();
  const toast = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = usePersistentFilter<View>('poRegister.list.view', 'overview');
  const [editing, setEditing] = useState<Row | null>(null);
  const [creating, setCreating] = useState(false);
  // The PO open in the full-page view (by id, so an edit shows straight away).
  const [viewingId, setViewingId] = useState<string | null>(null);
  const viewing = viewingId ? rows.find((r) => r.id === viewingId) ?? null : null;
  const [exporting, setExporting] = useState(false);
  // The PO whose PDF is being built (id), for the button's spinner.
  const [pdfFor, setPdfFor] = useState<string | null>(null);

  const [search, setSearch] = usePersistentFilter('poRegister.list.search', '');
  const [statusFilter, setStatusFilter] = usePersistentFilter<StatusFilter>('poRegister.list.status', '');

  // The quotation product catalogs (with catalog-editor changes) for the Item dropdown.
  const [products, setProducts] = useState<PoProductOption[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  useEffect(() => {
    fetchCached<CatalogOverrideRow[]>('/api/product-overrides', OPTIONS_TTL_MS)
      .then((rows) => setProducts(buildPoProductOptions(Array.isArray(rows) ? rows : [])))
      .catch(() => setProducts(buildPoProductOptions([])))
      .finally(() => setProductsLoading(false));
  }, []);
  const [poDateRange, setPoDateRange] = usePersistentFilter<DateRange>('poRegister.list.poDate', { from: '', to: '' });

  const today = todayIso();

  // Fetches only; state is set by the caller's .then, so the initial load
  // in the effect below sets state from a callback, never synchronously.
  const fetchRows = useCallback(async (): Promise<Row[] | null> => {
    try {
      const res = await fetch('/api/po-register');
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error || `Could not load the PO register (${res.status})`);
        return null;
      }
      return data.rows || [];
    } catch {
      toast.error('Network error while loading the PO register');
      return null;
    }
  }, [toast]);

  const applyRows = useCallback((list: Row[] | null) => {
    if (list) setRows(list);
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchRows().then(applyRows);
  }, [fetchRows, applyRows]);

  function load() {
    setLoading(true);
    fetchRows().then(applyRows);
  }

  // Sr No is the row's place in the whole register (oldest PO first), so a
  // PO keeps its number whatever the list is filtered by.
  const srNo = useMemo(() => new Map(rows.map((r, i) => [r.id, i + 1])), [rows]);

  const shown = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => {
      if (statusFilter === 'open' && !PO_OPEN_STATUSES.includes(r.order_status)) return false;
      if (statusFilter === 'overdue' && !isPoOverdue(r, today)) return false;
      if (statusFilter && statusFilter !== 'open' && statusFilter !== 'overdue' && r.order_status !== statusFilter) return false;
      if (!inDateRange(r.po_date, poDateRange)) return false;
      if (!words.length) return true;
      const hay = [r.po_number, r.customer_name, r.item_description, r.invoice_number, r.remarks, PO_STATUS_LABEL[r.order_status]]
        .join(' ')
        .toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [rows, search, statusFilter, poDateRange, today]);
  const pager = usePagination(shown, 25);
  const filtersActive = Boolean(search || statusFilter || poDateRange.from || poDateRange.to);

  // ---------- overview numbers ----------
  const stats = useMemo(() => {
    const open = rows.filter((r) => PO_OPEN_STATUSES.includes(r.order_status));
    const overdue = rows.filter((r) => isPoOverdue(r, today));
    const horizon = addDays(today, UPCOMING_DAYS);
    const upcoming = open
      .filter((r) => r.delivery_date && r.delivery_date >= today && r.delivery_date <= horizon)
      .sort((a, b) => (a.delivery_date! < b.delivery_date! ? -1 : 1));
    const pendingQty = open.reduce((n, r) => n + poPendingQty(r), 0);
    const toInvoice = rows.filter((r) => (r.order_status === 'completed' || r.order_status === 'partially_dispatched') && !r.invoice_number);

    const byCustomer = new Map<string, { name: string; total: number; open: number; poQty: number; sentQty: number }>();
    rows.forEach((r) => {
      if (r.order_status === 'cancelled') return;
      const key = r.customer_name.trim().toLowerCase();
      const c = byCustomer.get(key) ?? { name: r.customer_name, total: 0, open: 0, poQty: 0, sentQty: 0 };
      c.total += 1;
      if (PO_OPEN_STATUSES.includes(r.order_status)) c.open += 1;
      c.poQty += Number(r.po_qty) || 0;
      c.sentQty += Number(r.dispatch_qty) || 0;
      byCustomer.set(key, c);
    });
    const customers = [...byCustomer.values()].sort((a, b) => b.open - a.open || b.total - a.total).slice(0, 8);

    return {
      total: rows.length,
      open: open.length,
      overdue: overdue.sort((a, b) => (a.delivery_date! < b.delivery_date! ? -1 : 1)),
      upcoming,
      completed: rows.filter((r) => r.order_status === 'completed').length,
      pendingQty,
      toInvoice,
      customers
    };
  }, [rows, today]);

  function openList(filter: StatusFilter) {
    setStatusFilter(filter);
    setView('list');
  }

  function clearFilters() {
    setSearch('');
    setStatusFilter('');
    setPoDateRange({ from: '', to: '' });
  }

  async function handleDelete(r: Row) {
    if (!(await confirm({ message: `Delete PO ${r.po_number} (${r.customer_name}) from the register? This cannot be undone.`, danger: true }))) return;
    const res = await fetch(`/api/po-register/${r.id}`, { method: 'DELETE' });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      toast.error(data?.error || 'Could not delete');
      return;
    }
    setRows((list) => list.filter((x) => x.id !== r.id));
    if (viewingId === r.id) setViewingId(null);
    toast.success('PO deleted');
  }

  function handleSaved(saved: Row) {
    setRows((list) => {
      const next = list.some((x) => x.id === saved.id) ? list.map((x) => (x.id === saved.id ? saved : x)) : [...list, saved];
      // Keep the register order (PO date, then entry time) so Sr No stays right.
      return next.sort((a, b) => (a.po_date === b.po_date ? (a.created_at < b.created_at ? -1 : 1) : a.po_date < b.po_date ? -1 : 1));
    });
    setEditing(null);
    setCreating(false);
  }

  async function handleExport() {
    // List view exports what is on screen (filters applied); Overview exports everything.
    const data = view === 'list' ? shown : rows;
    setExporting(true);
    try {
      const statusLabel =
        statusFilter === 'open' ? 'Open orders' : statusFilter === 'overdue' ? 'Overdue deliveries' : statusFilter ? PO_STATUS_LABEL[statusFilter] : '';
      const scope = view === 'list' && filtersActive
        ? `Filtered: ${[statusLabel, search.trim() && `"${search.trim()}"`, (poDateRange.from || poDateRange.to) && `PO Date ${poDateRange.from || '…'} to ${poDateRange.to || '…'}`].filter(Boolean).join(', ')}`
        : 'All POs';
      await exportPoRegisterXlsx(data, { generatedBy: currentUserName, scope, branding });
    } catch {
      toast.error('Could not create the Excel file');
    } finally {
      setExporting(false);
    }
  }

  // PO Qty, Dispatch Qty and the invoice columns are left out so the table
  // fits the screen without sideways scrolling — they are on the row's view
  // page and in the Excel export.
  async function handleDownloadPdf(r: Row) {
    setPdfFor(r.id);
    try {
      await downloadPoRegisterPdf(r, { srNo: srNo.get(r.id), generatedBy: currentUserName, branding });
    } catch {
      toast.error('Could not create the PDF');
    } finally {
      setPdfFor(null);
    }
  }

  const columns: TableColumn<Row>[] = [
    { key: 'sr', header: 'Sr No', headerClassName: styles.nowrap, cellClassName: styles.muted, render: (r) => srNo.get(r.id) },
    { key: 'poDate', header: 'PO Date', headerClassName: styles.nowrap, cellClassName: styles.nowrap, render: (r) => formatDate(r.po_date) },
    { key: 'poNumber', header: 'PO Number', headerClassName: styles.nowrap, cellClassName: styles.nowrap, render: (r) => <strong>{r.po_number}</strong> },
    { key: 'customer', header: 'Customer Name', headerClassName: styles.nowrap, render: (r) => r.customer_name },
    { key: 'item', header: 'Item / Description', cellClassName: styles.desc, render: (r) => <ItemsCell text={r.item_description} /> },
    {
      key: 'delivery',
      header: 'Delivery Date',
      headerClassName: styles.nowrap,
      cellClassName: styles.nowrap,
      render: (r) => (
        <>
          {formatDate(r.delivery_date)}
          {isPoOverdue(r, today) && <span className={styles.overdueTag}>Overdue</span>}
        </>
      )
    },
    { key: 'status', header: 'Order Status', headerClassName: styles.nowrap, render: (r) => <StatusPill status={r.order_status} /> },
    { key: 'dispatchDate', header: 'Dispatch Date', headerClassName: styles.nowrap, cellClassName: styles.nowrap, render: (r) => formatDate(r.dispatch_date) },
    { key: 'remarks', header: 'Remarks', cellClassName: styles.desc, render: (r) => r.remarks || '—' },
    {
      key: 'actions',
      header: '',
      render: (r) => (
        <RowActions
          label={`Actions for PO ${r.po_number}`}
          actions={[
            { key: 'view', label: 'View', icon: <Eye />, onClick: () => setViewingId(r.id) },
            { key: 'pdf', label: pdfFor === r.id ? 'Preparing PDF…' : 'Download PDF', icon: <FileDown />, disabled: pdfFor === r.id, onClick: () => void handleDownloadPdf(r) },
            { key: 'edit', label: 'Edit', icon: <Pencil />, onClick: () => setEditing(r) },
            ...(r.can_delete ? [{ key: 'delete', label: 'Delete', icon: <Trash2 />, destructive: true, onClick: () => void handleDelete(r) }] : [])
          ]}
        />
      )
    }
  ];

  const closeForm = () => {
    setCreating(false);
    setEditing(null);
  };

  // New / Edit PO: the form takes the whole page, with a Back button —
  // same as New Marketing Request — instead of a pop-up over the list.
  if (creating || editing) {
    return (
      <AppShell
        title={editing ? `Edit PO ${editing.po_number}` : 'New PO'}
        subtitle="Regular customer POs — order, delivery, dispatch and invoice in one register."
      >
        <div className={styles.formTopBar}>
          <PageBackButton onBack={closeForm} label={viewing ? `Back to PO ${viewing.po_number}` : 'Back to PO Register'} />
        </div>
        <PoRegisterForm
          key={editing?.id ?? 'new'}
          record={editing}
          previous={rows}
          products={products}
          productsLoading={productsLoading}
          onCancel={closeForm}
          onSaved={handleSaved}
        />
      </AppShell>
    );
  }

  if (viewing) {
    return (
      <AppShell
        title={`PO ${viewing.po_number}`}
        subtitle={`${viewing.customer_name} · PO dated ${formatDate(viewing.po_date)}`}
      >
        <div className={styles.formTopBar}>
          <PageBackButton onBack={() => setViewingId(null)} label="Back to PO Register" />
        </div>
        <PoRegisterDetail
          record={viewing}
          srNo={srNo.get(viewing.id)}
          today={today}
          downloading={pdfFor === viewing.id}
          onDownload={() => void handleDownloadPdf(viewing)}
          onEdit={() => setEditing(viewing)}
          onDelete={() => void handleDelete(viewing)}
        />
      </AppShell>
    );
  }

  return (
    <AppShell
      fillPage={view === 'list'}
      title="PO Register"
      subtitle="Regular customer POs — order, delivery, dispatch and invoice in one register."
    >
      <div className={styles.topRow}>
        <SegmentedToggle<View>
          value={view}
          onChange={setView}
          options={[
            { value: 'overview', label: 'Overview' },
            { value: 'list', label: `List (${loading ? '…' : rows.length})` }
          ]}
        />
        <div className={styles.topActions}>
          <CommonButton variant="secondary" size="md" leadingIcon={<Download />} onClick={handleExport} loading={exporting} disabled={loading}>
            Export Excel
          </CommonButton>
          <CommonButton variant="primary" size="md" leadingIcon={<Plus />} onClick={() => setCreating(true)}>
            New PO
          </CommonButton>
        </div>
      </div>

      {view === 'overview' && (
        loading ? (
          <SkeletonTable rows={4} columns={4} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title="No POs in the register yet"
            message="Add the first customer PO — dispatch and invoice details can be filled in later."
            action={<CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setCreating(true)}>New PO</CommonButton>}
          />
        ) : (
          <>
            <div className={styles.statRow}>
              <StatTile value={stats.total} label="Total POs" onClick={() => openList('')} />
              <StatTile value={stats.open} label="Open orders" tone="info" onClick={() => openList('open')} />
              <StatTile value={stats.overdue.length} label="Overdue deliveries" tone="danger" onClick={() => openList('overdue')} />
              <StatTile value={stats.completed} label="Completed" tone="success" onClick={() => openList('completed')} />
              <StatTile value={formatQty(stats.pendingQty)} label="Qty pending dispatch" tone="warning" />
              <StatTile value={stats.toInvoice.length} label="Dispatched, not invoiced" tone="accent" />
            </div>

            <div className={styles.panels}>
              <section className={styles.panel}>
                <div className={styles.panelHead}>
                  <h3 className={styles.panelTitle}>Deliveries due</h3>
                  <span className={styles.panelMeta}>Overdue + next {UPCOMING_DAYS} days</span>
                </div>
                {stats.overdue.length + stats.upcoming.length === 0 ? (
                  <div className={styles.panelEmpty}>Nothing due in the next {UPCOMING_DAYS} days.</div>
                ) : (
                  <ul className={styles.miniList}>
                    {[...stats.overdue, ...stats.upcoming].slice(0, 10).map((r) => (
                      <li key={r.id} className={`${styles.miniItem} ${styles.clickable}`} onClick={() => setViewingId(r.id)}>
                        <span className={styles.miniMain}>
                          <span className={styles.miniTitle}>{r.customer_name}</span>
                          <span className={styles.miniSub}>{r.po_number}{r.item_description ? ` · ${r.item_description.split('\n').join(', ')}` : ''}</span>
                        </span>
                        <span className={`${styles.miniSide} ${isPoOverdue(r, today) ? styles.miniLate : ''}`}>
                          <span>{formatDate(r.delivery_date)}</span>
                          <span>{formatQty(poPendingQty(r))} pending</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className={styles.panel}>
                <div className={styles.panelHead}>
                  <h3 className={styles.panelTitle}>Customers</h3>
                  <span className={styles.panelMeta}>Most open orders first</span>
                </div>
                <ul className={styles.miniList}>
                  {stats.customers.map((c) => {
                    const pct = c.poQty > 0 ? Math.min(100, Math.round((c.sentQty / c.poQty) * 100)) : 0;
                    return (
                      <li key={c.name} className={styles.miniItem}>
                        <span className={styles.miniMain}>
                          <span className={styles.miniTitle}>{c.name}</span>
                          <span className={styles.miniSub}>{c.total} PO{c.total === 1 ? '' : 's'} · {c.open} open</span>
                        </span>
                        <span className={styles.miniSide}>
                          {pct}% dispatched
                          <span className={styles.bar} aria-hidden="true"><span className={styles.barFill} style={{ width: `${pct}%` }} /></span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <section className={styles.panel}>
                <div className={styles.panelHead}>
                  <h3 className={styles.panelTitle}>Orders by status</h3>
                  <span className={styles.panelMeta}>Click to see them in the list</span>
                </div>
                <ul className={styles.miniList}>
                  {PO_ORDER_STATUSES.map((s) => {
                    const count = rows.filter((r) => r.order_status === s.key).length;
                    return (
                      <li key={s.key} className={styles.miniItem} style={{ cursor: 'pointer' }} onClick={() => openList(s.key)}>
                        <StatusPill status={s.key} />
                        <span className={styles.miniSide}><strong>{count}</strong></span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            </div>
          </>
        )
      )}

      {view === 'list' && (
        <>
          <FilterBar>
            <SearchInput value={search} onChange={setSearch} placeholder="Search PO number, customer, item, invoice…" />
            <Dropdown
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as StatusFilter)}
              placeholder="All statuses"
              label="Status"
              options={[
                { value: 'open', label: 'Open orders' },
                { value: 'overdue', label: 'Overdue deliveries' },
                ...PO_ORDER_STATUSES.map((st) => ({ value: st.key, label: st.label }))
              ]}
            />
            <DateRangeFilter label="PO Date" value={poDateRange} onChange={setPoDateRange} />
            <ClearFiltersButton visible={filtersActive} onClear={clearFilters} />
            <RefreshButton onRefresh={load} loading={loading} pushRight />
          </FilterBar>

          {loading ? (
            <SkeletonTable rows={6} columns={10} />
          ) : rows.length === 0 ? (
            <EmptyState icon={ClipboardList} title="No POs in the register yet" message="Click “New PO” to add the first one." />
          ) : (
            <>
              <Table
                columns={columns}
                rows={pager.rows}
                rowKey={(r) => r.id}
                onRowClick={(r) => setViewingId(r.id)}
                empty={<div className={styles.panelEmpty}>No POs match these filters.</div>}
              />
              <TablePager {...pager.props} noun="POs" />
            </>
          )}
        </>
      )}

    </AppShell>
  );
}
