'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import CommonChip from './ui/CommonChip';
import PageBackButton from './ui/PageBackButton';
import { useToast } from './ui/ToastProvider';
import { SkeletonForm } from './ui/Skeleton';
import { OfficeOperationExpenseRecord } from '@/lib/types';
import { OFFICE_LOCATIONS, PAID_BY_OPTIONS, paidByOptionsFor } from '@/lib/officeOperationExpenseOptions';
import { useOrgBranding } from '@/lib/shellDataStore';
import calcStyles from './calculator.module.css';
import styles from './officeOperationExpenses.module.css';
import rd from './tmsRecordDetail.module.css';
import ae from './adminExpenseForm.module.css';
import oe from './officeExpenseForm.module.css';
import { CalendarDays, Check, Hash, Tag, Wallet } from 'lucide-react';
import Select from '@/components/ui/Select';

interface OptionsPayload {
  usecases: string[];
  usecaseSubOptions: Record<string, string[]>;
  usecaseFreeText: string;
  items: string[];
  itemSubOptions: Record<string, string[]>;
  itemFreeTextItems: string[];
}

const emptyForm = {
  date: '',
  officeLocation: '',
  usecase: '',
  usecaseDetail: '',
  itemName: '',
  itemSubNames: [] as string[],
  // Only used while itemSubNames includes 'Other' — the typed description
  // that replaces the literal "Other" in what's actually submitted, same
  // pattern as remarksOther below.
  itemSubOther: '',
  // Only used while itemName is one of ITEM_FREE_TEXT_ITEMS (Maintenance,
  // Rent) — the whole sub-selection is this one typed description rather
  // than a checkbox list. See handleSubmit.
  itemFreeTextDetail: '',
  itemQty: '',
  amount: '',
  description: '',
  remarks: '',
  // Only used while `remarks === 'Other'` — the typed name that becomes the
  // real submitted value (see handleSubmit).
  remarksOther: ''
};

/** Reopens a stored record as the form fields that would have produced it — same reasoning as the submit-time encoding below, run in reverse. */
function buildFormFromRecord(record: OfficeOperationExpenseRecord, options: OptionsPayload): typeof emptyForm {
  const isNamedOption = (PAID_BY_OPTIONS as readonly string[]).includes(record.remarks) && record.remarks !== 'Other';
  const knownSubs = options.itemSubOptions[record.item_name] ?? [];
  const customSub = record.item_sub_names.find((n) => !knownSubs.includes(n));
  const isFreeTextItem = options.itemFreeTextItems.includes(record.item_name);
  return {
    date: record.date,
    officeLocation: record.office_location,
    usecase: record.usecase,
    usecaseDetail: record.usecase_detail,
    itemName: record.item_name,
    itemSubNames: isFreeTextItem
      ? []
      : customSub
        ? record.item_sub_names.map((n) => (n === customSub ? 'Other' : n))
        : record.item_sub_names,
    itemSubOther: !isFreeTextItem ? (customSub ?? '') : '',
    itemFreeTextDetail: isFreeTextItem ? (record.item_sub_names[0] ?? '') : '',
    itemQty: record.item_qty === null ? '' : String(record.item_qty),
    amount: String(record.amount),
    description: record.description,
    remarks: isNamedOption ? record.remarks : record.remarks ? 'Other' : '',
    remarksOther: isNamedOption ? '' : record.remarks
  };
}

interface OfficeOperationExpenseFormProps {
  /** Present only when editing an existing expense. */
  editId?: string;
}

export default function OfficeOperationExpenseForm({ editId }: OfficeOperationExpenseFormProps) {
  const paidByOptions = paidByOptionsFor(useOrgBranding()?.orgId);
  const router = useRouter();
  const toast = useToast();

  const [options, setOptions] = useState<OptionsPayload | null>(null);
  const [record, setRecord] = useState<OfficeOperationExpenseRecord | null>(null);
  // Blocks the form until an edit's record has actually loaded — otherwise a
  // brand-new emptyForm would flash before the real values arrive.
  const [loadingRecord, setLoadingRecord] = useState(!!editId);
  const [saving, setSaving] = useState<'' | 'submit' | 'draft'>('');
  const [form, setForm] = useState(emptyForm);
  // "Don't notify" — submit without telling Accounts (e.g. back-filling old
  // entries). Drafts never notify anyway.
  const [dontNotify, setDontNotify] = useState(false);
  const isDraftRecord = !!record?.is_draft;
  // New entries and drafts can be (re)saved as a draft; a submitted one can't go back.
  const canDraft = !editId || isDraftRecord;

  const setField = useCallback(<K extends keyof typeof emptyForm>(key: K, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  }, []);

  // Sub-items are multi-select, so this toggles one value in or out of the list.
  const toggleSubItem = useCallback((value: string) => {
    setForm((prev) => {
      const nowOn = !prev.itemSubNames.includes(value);
      return {
        ...prev,
        itemSubNames: nowOn ? [...prev.itemSubNames, value] : prev.itemSubNames.filter((v) => v !== value),
        // Unchecking 'Other' clears its typed description too, so a stale
        // answer can't survive being deselected and then re-checked blank.
        itemSubOther: value === 'Other' && !nowOn ? '' : prev.itemSubOther
      };
    });
  }, []);

  // Which second-level fields the current selections call for. Driven entirely
  // by the server's option payload.
  const usecaseSubs = options && form.usecase ? options.usecaseSubOptions[form.usecase] : undefined;
  const usecaseIsFreeText = !!options && form.usecase === options.usecaseFreeText;
  const itemSubs = options && form.itemName ? options.itemSubOptions[form.itemName] : undefined;
  const itemIsFreeTextSelected = !!options && !!form.itemName && options.itemFreeTextItems.includes(form.itemName);

  useEffect(() => {
    fetch('/api/office-operation-expenses/options')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (data) setOptions(data); })
      .catch(() => { /* form falls back to disabled selects until this succeeds */ });
  }, []);

  useEffect(() => {
    if (!editId) return;
    let cancelled = false;
    fetch(`/api/office-operation-expenses/${editId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (!data) {
          toast.error('That expense could not be found');
          router.push('/office-operation-expenses');
          return;
        }
        setRecord(data);
      })
      .catch(() => {
        if (cancelled) return;
        toast.error('Failed to load the expense');
        router.push('/office-operation-expenses');
      })
      .finally(() => { if (!cancelled) setLoadingRecord(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId]);

  // Re-opening a stored record needs the known sub-item/free-text lists from
  // `options` to tell a plain value apart from a typed 'Other' — wait for
  // both before building the form.
  useEffect(() => {
    if (record && options) setForm(buildFormFromRecord(record, options));
  }, [record, options]);

  function goBack() {
    router.push('/office-operation-expenses');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await save(false);
  }

  // asDraft: nothing is required yet — the server still checks that what IS
  // filled in is valid, and runs the full rules when the draft is submitted.
  async function save(asDraft: boolean) {
    if (asDraft) {
      if (form.itemQty.trim() && !(Number(form.itemQty) > 0)) { toast.error('Item Qty must be greater than zero'); return; }
      if (form.amount.trim() && !(Number(form.amount) >= 0)) { toast.error('Amount must be a positive number'); return; }
    } else if (!validateForSubmit()) {
      return;
    }
    await send(asDraft);
  }

  function validateForSubmit(): boolean {
    if (!form.date) { toast.error('Select a date'); return false; }
    if (!form.officeLocation) { toast.error('Select the office location'); return false; }
    if (!form.usecase) { toast.error('Select a category'); return false; }
    if (usecaseSubs && !form.usecaseDetail) { toast.error(`Select which ${form.usecase.toLowerCase()} this is`); return false; }
    if (usecaseIsFreeText && !form.usecaseDetail.trim()) { toast.error('Describe the category'); return false; }
    if (!form.itemName) { toast.error('Select an expense head'); return false; }
    if (itemSubs?.length && !form.itemSubNames.length) { toast.error(form.itemName === 'Department' ? 'Select at least one department' : `Select at least one Item Name for ${form.itemName}`); return false; }
    if (form.itemSubNames.includes('Other') && !form.itemSubOther.trim()) { toast.error(`Describe the "Other" ${form.itemName} item`); return false; }
    if (itemIsFreeTextSelected && !form.itemFreeTextDetail.trim()) { toast.error(`Describe the ${form.itemName} expense`); return false; }
    if (!form.remarks) { toast.error('Select who paid'); return false; }
    if (form.remarks === 'Other' && !form.remarksOther.trim()) { toast.error('Enter the name of who paid'); return false; }
    // Qty is optional — only complain when something was typed and it's not a
    // usable number.
    if (form.itemQty.trim() && !(Number(form.itemQty) > 0)) { toast.error('Item Qty must be greater than zero'); return false; }
    if (!(Number(form.amount) > 0)) { toast.error('Amount must be greater than zero'); return false; }
    return true;
  }

  async function send(asDraft: boolean) {
    setSaving(asDraft ? 'draft' : 'submit');
    try {
      const payload = {
        date: form.date,
        officeLocation: form.officeLocation,
        usecase: form.usecase,
        usecaseDetail: usecaseSubs || usecaseIsFreeText ? form.usecaseDetail : '',
        itemName: form.itemName,
        itemSubNames: itemIsFreeTextSelected
          ? [form.itemFreeTextDetail.trim()]
          : // 'Other' itself is never stored — same reasoning as remarks below —
            // the typed description replaces it so the register reads what the
            // item actually was, not the literal word "Other".
            itemSubs?.length
            ? form.itemSubNames.map((n) => (n === 'Other' ? form.itemSubOther.trim() : n))
            : [],
        // Empty string, not 0 — the server reads '' as "not specified" and
        // stores NULL, whereas 0 would fail its positive-number check.
        itemQty: form.itemQty.trim(),
        amount: Number(form.amount),
        description: form.description,
        // 'Other' itself is never stored — the typed name is what Paid By
        // actually means in that case.
        remarks: form.remarks === 'Other' ? form.remarksOther.trim() : form.remarks,
        draft: asDraft,
        notify: asDraft ? undefined : !dontNotify
      };

      const res = await fetch(
        editId ? `/api/office-operation-expenses/${editId}` : '/api/office-operation-expenses',
        {
          method: editId ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error || `Failed to save (${res.status})`);
        return;
      }

      toast.success(asDraft ? 'Draft saved — nobody has been notified'
        : isDraftRecord ? 'Expense submitted'
          : editId ? 'Expense updated' : 'Expense saved');
      router.push('/office-operation-expenses');
    } catch {
      toast.error('Network error');
    } finally {
      setSaving('');
    }
  }

  const fieldCls = `${calcStyles.formControl} ${styles.fullWidth}`;
  const amountNum = Number(form.amount) || 0;
  const headText = form.itemName
    ? itemIsFreeTextSelected
      ? `${form.itemName}${form.itemFreeTextDetail ? ` · ${form.itemFreeTextDetail}` : ''}`
      : form.itemSubNames.length
        ? `${form.itemName} · ${form.itemSubNames.map((n) => (n === 'Other' ? form.itemSubOther || 'Other' : n)).join(', ')}`
        : form.itemName
    : '—';
  const paidByText = form.remarks === 'Other' ? form.remarksOther || 'Other' : form.remarks || '—';

  return (
    <AppShell title={editId ? 'Edit Expense' : 'Add Expense'} subtitle="HR/Admin office operating expense register">
      <div className={rd.topBar}>
        <PageBackButton fallbackRoute="/office-operation-expenses" label="Back to register" />
        <span className={rd.pendingPill}>
          <Hash size={13} aria-hidden="true" />
          {isDraftRecord
            ? <>Draft — nobody has been notified. Submit it when it&apos;s ready.</>
            : editId
              ? <>Editing{record?.sr_no ? ` Sr No. ${record.sr_no}` : ''} — the serial never changes once assigned</>
              : <>Sr No. is assigned automatically when you save</>}
        </span>
      </div>

      {loadingRecord ? (
        <SkeletonForm fields={8} />
      ) : (
        <form onSubmit={handleSubmit} className={ae.layout}>
          <div className={ae.main}>
            {/* ---- When & where ---- */}
            <section className={rd.panel}>
              <h3 className={rd.panelTitle}><CalendarDays size={16} aria-hidden="true" /> When &amp; where</h3>
              <div className={ae.fields}>
                <div>
                  <label className={styles.fieldLabel}>Date *</label>
                  <input type="date" className={fieldCls} value={form.date} onChange={(e) => setField('date', e.target.value)} />
                </div>
                <div>
                  <label className={styles.fieldLabel}>Office location *</label>
                  <div className={ae.seg} role="radiogroup" aria-label="Office location">
                    {OFFICE_LOCATIONS.map((loc) => (
                      <button
                        key={loc}
                        type="button"
                        role="radio"
                        aria-checked={form.officeLocation === loc}
                        className={`${ae.segBtn} ${form.officeLocation === loc ? ae.segBtnOn : ''}`}
                        onClick={() => setField('officeLocation', loc)}
                      >
                        {loc}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* ---- What it was ---- */}
            <section className={rd.panel}>
              <h3 className={rd.panelTitle}><Tag size={16} aria-hidden="true" /> What it was for</h3>
              <div className={ae.fields}>
                <div>
                  <label className={styles.fieldLabel}>Category *</label>
                  <Select
                    className={styles.fullWidth}
                    value={form.usecase}
                    onChange={(e) => { setField('usecase', e.target.value); setField('usecaseDetail', ''); }}
                    disabled={!options}
                  >
                    <option value="">Select category…</option>
                    {options?.usecases.map((u) => <option key={u} value={u}>{u}</option>)}
                  </Select>
                </div>

                {usecaseSubs && (
                  <div>
                    <label className={styles.fieldLabel}>{form.usecase} — which one? *</label>
                    <Select className={styles.fullWidth} value={form.usecaseDetail} onChange={(e) => setField('usecaseDetail', e.target.value)}>
                      <option value="">Select…</option>
                      {usecaseSubs.map((s) => <option key={s} value={s}>{s}</option>)}
                    </Select>
                  </div>
                )}

                {usecaseIsFreeText && (
                  <div>
                    <label className={styles.fieldLabel}>Specify category *</label>
                    <input type="text" className={fieldCls} placeholder="e.g. Annual audit" value={form.usecaseDetail} onChange={(e) => setField('usecaseDetail', e.target.value)} />
                  </div>
                )}

                <div>
                  <label className={styles.fieldLabel}>Expense head *</label>
                  <Select
                    className={styles.fullWidth}
                    value={form.itemName}
                    onChange={(e) => { setField('itemName', e.target.value); setForm((prev) => ({ ...prev, itemSubNames: [], itemSubOther: '', itemFreeTextDetail: '' })); }}
                    disabled={!options}
                  >
                    <option value="">Select expense head…</option>
                    {options?.items.map((i) => <option key={i} value={i}>{i}</option>)}
                  </Select>
                </div>
              </div>

              {!!itemSubs?.length && (
                <div className={oe.subBlock}>
                  <label className={styles.fieldLabel}>
                    {form.itemName === 'Department' ? 'Departments' : `${form.itemName} — item names`} *
                    {form.itemSubNames.length > 0 && <span className={oe.subCount}>{form.itemSubNames.length} selected</span>}
                  </label>
                  <div className={oe.subChips}>
                    {itemSubs.map((sub) => (
                      <CommonChip key={sub} size="sm" selected={form.itemSubNames.includes(sub)} onClick={() => toggleSubItem(sub)}>
                        {sub}
                      </CommonChip>
                    ))}
                  </div>
                  {form.itemSubNames.includes('Other') && (
                    <input type="text" className={fieldCls} placeholder="What is it?" value={form.itemSubOther} onChange={(e) => setField('itemSubOther', e.target.value)} />
                  )}
                </div>
              )}

              {itemIsFreeTextSelected && (
                <div className={oe.subBlock}>
                  <label className={styles.fieldLabel}>{form.itemName} — what is it? *</label>
                  <input
                    type="text"
                    className={fieldCls}
                    placeholder={form.itemName === 'Rent' ? 'e.g. October office rent' : form.itemName === 'Maintenance' ? 'e.g. AC servicing, plumbing repair' : 'Describe what this was for'}
                    value={form.itemFreeTextDetail}
                    onChange={(e) => setField('itemFreeTextDetail', e.target.value)}
                  />
                </div>
              )}

              <div>
                <label className={styles.fieldLabel}>Description</label>
                <textarea className={fieldCls} rows={2} placeholder="What was purchased or paid for" value={form.description} onChange={(e) => setField('description', e.target.value)} />
              </div>
            </section>

            {/* ---- Amount & payment ---- */}
            <section className={rd.panel}>
              <h3 className={rd.panelTitle}><Wallet size={16} aria-hidden="true" /> Amount &amp; payment</h3>
              <div className={ae.fields}>
                <div>
                  <label className={styles.fieldLabel}>Amount (₹) *</label>
                  <input type="number" className={`${fieldCls} ${ae.amount}`} placeholder="e.g. 4800" value={form.amount} onChange={(e) => setField('amount', e.target.value)} min="0" step="0.01" />
                </div>
                <div>
                  <label className={styles.fieldLabel}>Item qty</label>
                  <input type="number" className={fieldCls} placeholder="Optional" value={form.itemQty} onChange={(e) => setField('itemQty', e.target.value)} min="0" step="0.01" />
                </div>
              </div>
              <div className={oe.subBlock}>
                <label className={styles.fieldLabel}>Paid by *</label>
                <div className={oe.paidBy} role="radiogroup" aria-label="Paid by">
                  {paidByOptions.map((p) => (
                    <button
                      key={p}
                      type="button"
                      role="radio"
                      aria-checked={form.remarks === p}
                      className={`${oe.payer} ${form.remarks === p ? oe.payerOn : ''}`}
                      onClick={() => { setField('remarks', p); if (p !== 'Other') setField('remarksOther', ''); }}
                    >
                      <span className={oe.payerDot} aria-hidden="true">{form.remarks === p ? <Check size={11} /> : p.slice(0, 1)}</span>
                      {p}
                    </button>
                  ))}
                </div>
                {form.remarks === 'Other' && (
                  <input className={fieldCls} placeholder="Enter name *" value={form.remarksOther} onChange={(e) => setField('remarksOther', e.target.value)} />
                )}
              </div>
            </section>
          </div>

          {/* ---- Summary (sticky) ---- */}
          <aside className={ae.side}>
            <section className={`${rd.panel} ${ae.summary}`}>
              <h3 className={rd.panelTitle}>Summary</h3>
              <dl className={ae.sumList}>
                <div><dt>Date</dt><dd>{form.date || '—'}</dd></div>
                <div><dt>Office</dt><dd>{form.officeLocation || '—'}</dd></div>
                <div><dt>Category</dt><dd title={form.usecaseDetail ? `${form.usecase} · ${form.usecaseDetail}` : form.usecase}>{form.usecase ? `${form.usecase}${form.usecaseDetail ? ` · ${form.usecaseDetail}` : ''}` : '—'}</dd></div>
                <div><dt>Head</dt><dd title={headText}>{headText}</dd></div>
                {form.itemQty && <div><dt>Qty</dt><dd>{form.itemQty}</dd></div>}
                <div><dt>Paid by</dt><dd>{paidByText}</dd></div>
              </dl>
              <div className={ae.total}>
                <span>Amount</span>
                <strong>₹{amountNum.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
              </div>
              {/* An ordinary edit never notified anyone, so the option only
                  appears where a save would: a new entry or a draft's submit. */}
              {canDraft && (
                <label className={ae.dontNotify} title="Save without notifying Accounts — e.g. when back-filling old entries">
                  <input type="checkbox" checked={dontNotify} onChange={(e) => setDontNotify(e.target.checked)} />
                  <span>Don&apos;t notify anyone</span>
                </label>
              )}
              <div className={ae.sumButtons}>
                <CommonButton type="submit" variant="primary" leadingIcon={<Check />} loading={saving === 'submit'} disabled={!!saving} loadingLabel={editId && !isDraftRecord ? 'Updating…' : 'Saving…'}>
                  {isDraftRecord ? 'Submit Expense' : editId ? 'Update Expense' : 'Save Expense'}
                </CommonButton>
                {canDraft && (
                  <CommonButton variant="secondary" onClick={() => save(true)} loading={saving === 'draft'} disabled={!!saving} loadingLabel="Saving…">
                    Save as draft
                  </CommonButton>
                )}
                <CommonButton variant="secondary" onClick={goBack} disabled={!!saving}>Cancel</CommonButton>
              </div>
            </section>
          </aside>
        </form>
      )}
    </AppShell>
  );
}
