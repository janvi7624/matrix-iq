'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { UNALLOCATED_EMPLOYEE_ID } from '@/lib/adminExpenseUnallocated';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import PageBackButton from './ui/PageBackButton';
import BackTitle from './ui/BackTitle';
import SearchInput from './ui/SearchInput';
import { useToast } from './ui/ToastProvider';
import { SkeletonForm } from './ui/Skeleton';
import { AdminEntry, UserOption } from './AdminExpensesView';
import calcStyles from './calculator.module.css';
import styles from './adminExpenses.module.css';
import rd from './tmsRecordDetail.module.css';
import ae from './adminExpenseForm.module.css';
import { Bus, Check, Hotel, Pencil, Plane, Receipt, Stamp, TrainFront, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { fetchCached } from '@/lib/fetchCached';
import Select from './ui/Select';

const EXPENSE_TYPES = ['Hotel', 'Visa Expense', 'Bus Ticket', 'Train Ticket', 'Flight Ticket', 'Other Expense'];
// Everything except 'Other Expense' itself — used to tell "this row's
// description IS one of the fixed types" from "this row's description is
// actually a custom label someone typed under Other Expense" (the DB just
// stores whatever was typed as `description`, there's no separate is_other
// flag).
const KNOWN_TYPES = EXPENSE_TYPES.filter((t) => t !== 'Other Expense');

// Whole days between two DATEONLY ('YYYY-MM-DD') strings — used both for
// Hotel's "N night(s)" hint and a return flight's "same-day return" /
// "returns after N day(s)" hint.
function daysBetween(start: string, end: string): number {
  if (!start || !end) return 0;
  const ms = new Date(end + 'T00:00:00').getTime() - new Date(start + 'T00:00:00').getTime();
  return Math.max(0, Math.round(ms / 86400000));
}

function dateRangeHint(description: string, days: number): string {
  if (description === 'Hotel') return `${days} night${days === 1 ? '' : 's'}`;
  if (days === 0) return 'Same-day return';
  return `Returns after ${days} day${days === 1 ? '' : 's'}`;
}

function formatCurrency(n: number): string {
  return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

interface AdminExpenseFormProps {
  /** Present only when editing an existing batch. */
  editBatchId?: string;
}

export default function AdminExpenseForm({ editBatchId }: AdminExpenseFormProps) {
  const router = useRouter();
  const toast = useToast();

  const [users, setUsers] = useState<UserOption[]>([]);
  const [saving, setSaving] = useState<'' | 'submit' | 'draft'>('');
  const [loadingEntry, setLoadingEntry] = useState(!!editBatchId);
  // The batch being edited is still a draft — it can be saved again as a
  // draft, or submitted (which is when the approver / Accounts are told).
  const [isDraftEntry, setIsDraftEntry] = useState(false);
  // "Don't notify" — submit silently (e.g. back-filling old entries). Applies
  // to this one save only; drafts never notify anyway.
  const [dontNotify, setDontNotify] = useState(false);

  const [type, setType] = useState('');
  const [date, setDate] = useState('');
  const [checkInDate, setCheckInDate] = useState('');
  const [checkOutDate, setCheckOutDate] = useState('');
  const [location, setLocation] = useState('');
  const [fromLocation, setFromLocation] = useState('');
  const [toLocation, setToLocation] = useState('');
  const [otherType, setOtherType] = useState('');
  const [totalAmount, setTotalAmount] = useState('');
  const [selectedEmployees, setSelectedEmployees] = useState<string[]>([]);
  const [empSearch, setEmpSearch] = useState('');
  // 'return' reuses the same checkOutDate state/column Hotel already uses
  // for check-out — here it means "return date" instead. Only meaningful
  // when type is Flight Ticket; Bus/Train stay one-way only, per the ask.
  const [flightTripType, setFlightTripType] = useState<'one_way' | 'return'>('one_way');

  const isTicket = type === 'Bus Ticket' || type === 'Train Ticket' || type === 'Flight Ticket';
  const isFlight = type === 'Flight Ticket';
  const isHotel = type === 'Hotel';
  const isVisa = type === 'Visa Expense';
  const isOther = type === 'Other Expense';
  const isReturnFlight = isFlight && flightTripType === 'return';
  const nights = isHotel ? daysBetween(checkInDate, checkOutDate) : 0;
  const returnGapDays = isReturnFlight ? daysBetween(date, checkOutDate) : 0;

  const amt = Number(totalAmount) || 0;
  const splitCount = selectedEmployees.length;
  const perPerson = splitCount > 0 ? Math.round((amt / splitCount) * 100) / 100 : 0;

  const filteredUsers = useMemo(() => {
    if (!empSearch.trim()) return users;
    const q = empSearch.toLowerCase();
    return users.filter((u) => u.name.toLowerCase().includes(q) || u.username.toLowerCase().includes(q));
  }, [users, empSearch]);

  useEffect(() => {
    fetchCached('/api/users/lite').then((data) => setUsers(Array.isArray(data) ? data : []));
  }, []);

  useEffect(() => {
    if (!editBatchId) return;
    let cancelled = false;
    fetch(`/api/admin-expenses?batchId=${encodeURIComponent(editBatchId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        const entry = data?.entry as AdminEntry | undefined;
        if (!entry) {
          toast.error('That expense entry could not be found');
          router.push('/admin-expenses');
          return;
        }
        applyEntry(entry);
      })
      .catch(() => {
        if (cancelled) return;
        toast.error('Failed to load the expense');
        router.push('/admin-expenses');
      })
      .finally(() => { if (!cancelled) setLoadingEntry(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editBatchId]);

  function applyEntry(entry: AdminEntry) {
    const known = KNOWN_TYPES.includes(entry.description);
    setIsDraftEntry(entry.approval_status === 'draft');
    setType(known ? entry.description : 'Other Expense');
    // A draft saved before its label was typed is stored under the generic
    // name — reopen it with the label still empty.
    setOtherType(known || entry.description === 'Other Expense' ? '' : entry.description);
    setTotalAmount(String(entry.total_amount));
    setSelectedEmployees(entry.employees.map((e) => e.id));
    if (entry.description === 'Hotel') {
      setDate('');
      setCheckInDate(entry.date);
      setCheckOutDate(entry.check_out_date);
      setLocation(entry.from_location);
      setFromLocation('');
      setToLocation('');
      setFlightTripType('one_way');
    } else {
      setDate(entry.date);
      setCheckInDate('');
      setFromLocation(entry.from_location);
      setToLocation(entry.to_location);
      // Visa Expense stores its optional "Details" note in from_location,
      // same column an unrecognized/custom "Other Expense" type's note
      // lives in — everything else (ticket "From") isn't shown via
      // `location` so it stays blank there.
      setLocation(entry.description === 'Visa Expense' || !known ? entry.from_location : '');
      // A return-trip Flight Ticket has its return date in the same
      // check_out_date column Hotel uses for check-out.
      if (entry.description === 'Flight Ticket' && entry.check_out_date) {
        setFlightTripType('return');
        setCheckOutDate(entry.check_out_date);
      } else {
        setFlightTripType('one_way');
        setCheckOutDate('');
      }
    }
    setEmpSearch('');
  }

  // 'Other / Unallocated' is exclusive — a cost that belongs to nobody
  // cannot also be split between people, so picking it clears the employee
  // selection and picking an employee clears it.
  const isUnallocated = selectedEmployees.length === 1 && selectedEmployees[0] === UNALLOCATED_EMPLOYEE_ID;

  function toggleEmployee(id: string) {
    setSelectedEmployees((prev) => {
      const without = prev.filter((e) => e !== UNALLOCATED_EMPLOYEE_ID);
      return without.includes(id) ? without.filter((e) => e !== id) : [...without, id];
    });
  }

  function toggleUnallocated() {
    setSelectedEmployees((prev) =>
      prev.length === 1 && prev[0] === UNALLOCATED_EMPLOYEE_ID ? [] : [UNALLOCATED_EMPLOYEE_ID]
    );
  }

  function selectAll() {
    setSelectedEmployees(filteredUsers.map((u) => u.id));
  }

  function deselectAll() {
    setSelectedEmployees([]);
  }

  function goBack() {
    router.push('/admin-expenses');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await save(false);
  }

  // asDraft: only the type and the employees are needed (they decide how the
  // batch is stored); everything else is checked when the draft is submitted.
  async function save(asDraft: boolean) {
    if (!type) { toast.error('Select expense type'); return; }
    if (asDraft) {
      if (!selectedEmployees.length) { toast.error('Select at least one employee, or tick Other / Unallocated'); return; }
    } else if (isHotel) {
      if (!checkInDate || !checkOutDate) { toast.error('Select check-in and check-out dates'); return; }
      if (checkOutDate <= checkInDate) { toast.error('Check-out date must be after check-in date'); return; }
      if (!location.trim()) { toast.error('Enter location for hotel'); return; }
    } else {
      if (!date) { toast.error('Select date'); return; }
      if (isTicket && (!fromLocation.trim() || !toLocation.trim())) { toast.error('Enter From and To for ticket'); return; }
      if (isOther && !otherType.trim()) { toast.error('Specify the expense type'); return; }
      if (isReturnFlight) {
        if (!checkOutDate) { toast.error('Select a return date'); return; }
        // Same-day return IS allowed here (unlike Hotel's checkout-after-
        // checkin rule) — that's the whole point of this field.
        if (checkOutDate < date) { toast.error('Return date cannot be before the departure date'); return; }
      }
    }
    if (!asDraft) {
      if (!totalAmount || amt <= 0) { toast.error('Enter valid amount'); return; }
      if (!selectedEmployees.length) { toast.error('Select at least one employee, or tick Other / Unallocated'); return; }
    }

    setSaving(asDraft ? 'draft' : 'submit');
    try {
      const payload: Record<string, unknown> = {
        type,
        otherType: isOther ? otherType.trim() : undefined,
        date: isHotel ? undefined : date,
        checkInDate: isHotel ? checkInDate : undefined,
        checkOutDate: isHotel ? checkOutDate : (isReturnFlight ? checkOutDate : undefined),
        location: isHotel ? location : ((isOther || isVisa) ? location.trim() : undefined),
        fromLocation: isTicket ? fromLocation : undefined,
        toLocation: isTicket ? toLocation : undefined,
        totalAmount: amt,
        employeeIds: selectedEmployees,
        draft: asDraft,
        notify: asDraft ? undefined : !dontNotify,
      };

      let res: Response;
      if (editBatchId) {
        payload.batchId = editBatchId;
        res = await fetch('/api/admin-expenses', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } else {
        res = await fetch('/api/admin-expenses', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      }

      const data = await res.json().catch(() => null);
      if (!res.ok) { toast.error(data?.error || `Failed (${res.status})`); return; }
      toast.success(data?.message || (asDraft ? 'Draft saved' : editBatchId ? 'Updated' : 'Expense added'));
      router.push('/admin-expenses');
    } catch (err) {
      console.error('Submit error:', err);
      toast.error('Network error');
    } finally {
      setSaving('');
    }
  }

  // New entries and drafts can be (re)saved as a draft; a submitted batch can't go back.
  const canDraft = !editBatchId || isDraftEntry;
  const submitLabel = isDraftEntry ? 'Submit Expense' : editBatchId ? 'Update Expense' : 'Add Expense';

  const TYPE_ICON: Record<string, LucideIcon> = {
    Hotel: Hotel,
    'Visa Expense': Stamp,
    'Bus Ticket': Bus,
    'Train Ticket': TrainFront,
    'Flight Ticket': Plane,
    'Other Expense': Receipt
  };
  const fieldCls = `${calcStyles.formControl} ${styles.fullWidth}`;
  const whenText = isHotel
    ? checkInDate ? `${checkInDate}${checkOutDate ? ` → ${checkOutDate}` : ''}` : '—'
    : date ? `${date}${isReturnFlight && checkOutDate ? ` ⇄ ${checkOutDate}` : ''}` : '—';
  const whereText = isTicket ? (fromLocation || toLocation ? `${fromLocation || '…'} → ${toLocation || '…'}` : '—') : location || '—';

  const back = <PageBackButton fallbackRoute="/admin-expenses" />;
  // A new expense has nothing else for the top row, so Back goes in the first card.
  const backInCard = !loadingEntry && !editBatchId && !isDraftEntry;

  return (
    <AppShell title={editBatchId ? 'Edit Expense' : 'Add Expense'} subtitle="Add hotel & ticket expenses split across employees">
      {!backInCard && <div className={rd.topBar}>
        {back}
        {editBatchId && !isDraftEntry && <span className={rd.pendingPill}><Pencil size={13} aria-hidden="true" /> Editing — changes update every employee row in this batch</span>}
        {isDraftEntry && <span className={rd.pendingPill}><Pencil size={13} aria-hidden="true" /> Draft — nobody has been notified. Submit it when it&apos;s ready.</span>}
      </div>}

      {loadingEntry ? (
        <SkeletonForm fields={8} />
      ) : (
        <form onSubmit={handleSubmit} className={ae.layout}>
          <div className={ae.main}>
            {/* ---- Type ---- */}
            <section className={rd.panel}>
              <BackTitle back={backInCard ? back : undefined}><h3 className={rd.panelTitle}>Expense type</h3></BackTitle>
              <div className={ae.typeGrid} role="radiogroup" aria-label="Expense type">
                {EXPENSE_TYPES.map((t) => {
                  const Icon = TYPE_ICON[t] || Receipt;
                  return (
                    <button key={t} type="button" role="radio" aria-checked={type === t} className={`${ae.typeCard} ${type === t ? ae.typeCardOn : ''}`} onClick={() => setType(t)}>
                      <Icon size={20} aria-hidden="true" />
                      <span>{t.replace(' Expense', '').replace(' Ticket', '')}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* ---- Details ---- */}
            {type && (
              <section className={rd.panel}>
                <h3 className={rd.panelTitle}>Details</h3>
                <div className={ae.fields}>
                  {isHotel ? (
                    <>
                      <div>
                        <label className={styles.fieldLabel}>Check-in date *</label>
                        <input type="date" className={fieldCls} value={checkInDate} onChange={(e) => setCheckInDate(e.target.value)} />
                      </div>
                      <div>
                        <label className={styles.fieldLabel}>Check-out date *</label>
                        <input type="date" className={fieldCls} value={checkOutDate} min={checkInDate || undefined} onChange={(e) => setCheckOutDate(e.target.value)} />
                        {nights > 0 && <div className={styles.fieldHint}>{dateRangeHint('Hotel', nights)}</div>}
                      </div>
                      <div>
                        <label className={styles.fieldLabel}>Location *</label>
                        <input type="text" className={fieldCls} placeholder="e.g. Ahmedabad" value={location} onChange={(e) => setLocation(e.target.value)} />
                      </div>
                    </>
                  ) : (
                    <div>
                      <label className={styles.fieldLabel}>{isTicket ? 'Travel date *' : 'Date *'}</label>
                      <input type="date" className={fieldCls} value={date} onChange={(e) => setDate(e.target.value)} />
                    </div>
                  )}

                  {isTicket && (
                    <>
                      <div>
                        <label className={styles.fieldLabel}>From *</label>
                        <input type="text" className={fieldCls} placeholder="e.g. Ahmedabad" value={fromLocation} onChange={(e) => setFromLocation(e.target.value)} />
                      </div>
                      <div>
                        <label className={styles.fieldLabel}>To *</label>
                        <input type="text" className={fieldCls} placeholder="e.g. Mumbai" value={toLocation} onChange={(e) => setToLocation(e.target.value)} />
                      </div>
                    </>
                  )}

                  {isFlight && (
                    <div>
                      <label className={styles.fieldLabel}>Trip type *</label>
                      <div className={ae.seg}>
                        {(['one_way', 'return'] as const).map((k) => (
                          <button key={k} type="button" className={`${ae.segBtn} ${flightTripType === k ? ae.segBtnOn : ''}`} onClick={() => setFlightTripType(k)}>
                            {k === 'one_way' ? 'One-way' : 'Return'}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {isReturnFlight && (
                    <div>
                      <label className={styles.fieldLabel}>Return date *</label>
                      <input type="date" className={fieldCls} value={checkOutDate} min={date || undefined} onChange={(e) => setCheckOutDate(e.target.value)} />
                      {checkOutDate && <div className={styles.fieldHint}>{dateRangeHint('Flight Ticket', returnGapDays)}</div>}
                    </div>
                  )}

                  {isVisa && (
                    <div>
                      <label className={styles.fieldLabel}>Details (optional)</label>
                      <input type="text" className={fieldCls} placeholder="e.g. US Visa, UK Visa Renewal" value={location} onChange={(e) => setLocation(e.target.value)} />
                    </div>
                  )}

                  {isOther && (
                    <>
                      <div>
                        <label className={styles.fieldLabel}>Specify type *</label>
                        <input type="text" className={fieldCls} placeholder="e.g. Taxi, Courier, Parking" value={otherType} onChange={(e) => setOtherType(e.target.value)} />
                      </div>
                      <div>
                        <label className={styles.fieldLabel}>Location / details (optional)</label>
                        <input type="text" className={fieldCls} placeholder="e.g. Ahmedabad" value={location} onChange={(e) => setLocation(e.target.value)} />
                      </div>
                    </>
                  )}

                  <div>
                    <label className={styles.fieldLabel}>Total amount (₹) *</label>
                    <input type="number" className={`${fieldCls} ${ae.amount}`} placeholder="e.g. 4000" value={totalAmount} onChange={(e) => setTotalAmount(e.target.value)} min="0" step="0.01" />
                  </div>
                </div>
              </section>
            )}

            {/* ---- Employees ---- */}
            <section className={rd.panel}>
              <h3 className={rd.panelTitle}>
                <Users size={16} aria-hidden="true" /> Employees
                <span className={rd.count}>{isUnallocated ? 'Unallocated' : `${selectedEmployees.length} selected`}</span>
              </h3>

              {/* For a cost nobody is the beneficiary of — a courier fee, a
                  stall rental. Without it such an expense had to be pinned to
                  whoever happened to be picked. */}
              <label className={`${ae.unalloc} ${isUnallocated ? ae.unallocOn : ''}`}>
                <input type="checkbox" checked={isUnallocated} onChange={toggleUnallocated} />
                <span>
                  <strong>Other / Unallocated</strong>
                  <span className={rd.hint}>No specific employee — the full amount is recorded on its own, not split.</span>
                </span>
              </label>

              <div className={ae.empTools}>
                <SearchInput className={styles.employeeSearchInput} placeholder="Search employees…" value={empSearch} onChange={(v) => setEmpSearch(v)} />
                <CommonButton variant="secondary" size="sm" onClick={selectAll}>Select all</CommonButton>
                <CommonButton variant="ghost" size="sm" onClick={deselectAll}>Clear</CommonButton>
              </div>

              <div className={ae.empGrid}>
                {filteredUsers.map((u) => {
                  const on = selectedEmployees.includes(u.id);
                  const name = u.name || u.username;
                  return (
                    <label key={u.id} className={`${ae.emp} ${on ? ae.empOn : ''}`}>
                      <input type="checkbox" checked={on} onChange={() => toggleEmployee(u.id)} />
                      <span className={ae.empAvatar} aria-hidden="true">{on ? <Check size={13} /> : name.slice(0, 1).toUpperCase()}</span>
                      <span className={ae.empName} title={name}>{name}</span>
                    </label>
                  );
                })}
                {filteredUsers.length === 0 && <p className={rd.muted}>No employees found</p>}
              </div>
            </section>
          </div>

          {/* ---- Summary (sticky) ---- */}
          <aside className={ae.side}>
            <section className={`${rd.panel} ${ae.summary}`}>
              <h3 className={rd.panelTitle}>Summary</h3>
              <dl className={ae.sumList}>
                <div><dt>Type</dt><dd>{type ? (isOther && otherType ? otherType : type) : '—'}</dd></div>
                <div><dt>When</dt><dd>{whenText}</dd></div>
                <div><dt>Where</dt><dd>{whereText}</dd></div>
                <div><dt>Split between</dt><dd>{isUnallocated ? 'Unallocated' : splitCount ? `${splitCount} employee${splitCount > 1 ? 's' : ''}` : '—'}</dd></div>
              </dl>
              <div className={ae.total}>
                <span>Total</span>
                <strong>{amt > 0 ? formatCurrency(amt) : '₹0'}</strong>
              </div>
              {amt > 0 && splitCount > 1 && (
                <div className={ae.perPerson}>
                  {formatCurrency(amt)} ÷ {splitCount} = <strong>{formatCurrency(perPerson)}</strong> each
                </div>
              )}
              <label className={ae.dontNotify} title="Save without in-app notifications or emails — e.g. when back-filling old entries">
                <input type="checkbox" checked={dontNotify} onChange={(e) => setDontNotify(e.target.checked)} />
                <span>Don&apos;t notify anyone</span>
              </label>
              <div className={ae.sumButtons}>
                <CommonButton type="submit" variant="primary" leadingIcon={<Check />} loading={saving === 'submit'} disabled={!!saving} loadingLabel={editBatchId && !isDraftEntry ? 'Updating…' : 'Saving…'}>
                  {submitLabel}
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
