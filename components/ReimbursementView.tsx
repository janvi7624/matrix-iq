'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { UserRole, ReimbursementRecord, ReimbursementSheetRecord, ReimbursementSheetStatus, ReimbursementDeadlineInfo } from '@/lib/types';
import { numberToIndianWords } from '@/lib/numberToWords';
import { checkSubmittablePeriod, lastClaimableMonth, isWithinAddWindow } from '@/lib/reimbursementPeriod';
import { Download, Pencil, Plus, Receipt, Trash2 } from 'lucide-react';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import CommonChip from './ui/CommonChip';
import PageBackButton from './ui/PageBackButton';
import { SkeletonTable } from './ui/Skeleton';
import ReimbursementBulkAddForm from './ReimbursementBulkAddForm';
import { useToast } from './ui/ToastProvider';
import historyStyles from './quotationHistory.module.css';
import calcStyles from './calculator.module.css';
import styles from './reimbursement.module.css';
import { fetchCached } from '@/lib/fetchCached';
import RowActions from './ui/RowActions';
import { RefreshButton } from './ui/ListControls';
import Select from './ui/Select';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import StatTile from './ui/StatTile';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import EmptyState from './ui/EmptyState';
import Dropdown from './ui/Dropdown';
import { useOrgBranding } from '@/lib/shellDataStore';

interface Props {
  currentUser: { username: string; role: UserRole; isPrivileged: boolean; isReviewer: boolean };
}

interface UserOption { id: string; username: string; name: string }

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// A sheet still sitting unapproved 2+ calendar months after its own period
// is the "on hold for months" pattern the Pending Approvals queue exists to
// surface — the queue itself has no month filter (app/api/reimbursement/
// sheet/pending/route.ts), so these don't disappear, but nothing previously
// distinguished them from this month's fresh submissions when scanning the
// list.
const STALE_MONTHS_THRESHOLD = 2;
function monthsBehind(sheetYear: number, sheetMonth: number, now: Date): number {
  return (now.getFullYear() * 12 + now.getMonth()) - (sheetYear * 12 + (sheetMonth - 1));
}

// Kept in step with ReimbursementBulkAddForm's own list — the two forms write
// to the same column, so an option missing from one is a category that
// silently can't be claimed through that route. 'Parking Fees' sits before
// 'Other' so the catch-all stays last.
const DESCRIPTION_OPTIONS = ['Lunch', 'Dinner', 'Snacks', 'Conveyance', 'Bus Ticket', 'Train Ticket', 'Flight Ticket', 'Hotel', 'Parking Fees', 'Other'];

const TRAVEL_DESCRIPTIONS = new Set(['Conveyance', 'Bus Ticket', 'Train Ticket', 'Flight Ticket']);

const VEHICLE_RATE: Record<string, number> = { '2 Wheeler': 4, '4 Wheeler': 8, 'Cab': 0 };

const MODE_OPTIONS = ['Cash', 'UPI', 'Bank Transfer', 'Credit Card', 'Debit Card', 'Cheque', 'Other'];

const EMPTY_FORM = {
  date: '', description: '', descriptionType: '' as string, employeeIds: [] as string[],
  guestNames: [] as string[],
  fromLocation: '', toLocation: '', kilometers: '',
  amount: '', modeOfPayment: '', attachmentUrls: [] as string[],
  vehicleType: '' as string,
};

const STATUS_CONFIG: Record<ReimbursementSheetStatus, { label: string; color: string; bg: string; step: number }> = {
  draft:                     { label: 'Draft',                    color: 'var(--mx-ink-muted)', bg: 'var(--mx-gray-100)', step: 0 },
  submitted:                 { label: 'Awaiting Manager Approval', color: 'var(--mx-amber-600)', bg: 'var(--mx-amber-50)', step: 1 },
  manager_approved:          { label: 'Manager Approved',         color: 'var(--mx-blue-600)', bg: 'var(--mx-blue-50)', step: 2 },
  manager_change_requested:  { label: 'Changes Requested (Manager)', color: 'var(--mx-brand)', bg: 'var(--mx-red-50)', step: 1 },
  hr_approved:               { label: 'HR Approved',              color: 'var(--mx-violet-600)', bg: 'var(--mx-violet-50)', step: 3 },
  hr_change_requested:       { label: 'Changes Requested (HR)',   color: 'var(--mx-brand)', bg: 'var(--mx-red-50)', step: 2 },
  payment_done:              { label: 'Payment Completed',        color: 'var(--mx-green-600)', bg: 'var(--mx-green-50)', step: 4 },
};

// A department manager's own sheet skips manager review entirely (routed
// straight to HR — see the submit route) and lands on "manager_approved"
// with no manager_name recorded. "Manager Approved" would misleadingly
// imply someone reviewed it, so relabel that specific case.
function statusLabel(cfg: { label: string }, status: ReimbursementSheetStatus, managerName: string | null | undefined): string {
  if (status === 'manager_approved' && !managerName) return 'Sent to HR';
  return cfg.label;
}

const STEPS = ['Employee', 'Manager', 'HR', 'Accounts'];

function formatDate(iso: string): string {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); } catch { return iso; }
}

function friendlyFileName(url: string): string {
  const parts = url.split('/');
  const raw = decodeURIComponent(parts[parts.length - 1] || 'file');
  const match = raw.match(/^\d+-[a-f0-9]+-(.+)$/);
  return match?.[1] || raw;
}

function StepIndicator({ currentStep, status }: { currentStep: number; status: ReimbursementSheetStatus }) {
  const isChangeReq = status.includes('change_requested');
  return (
    <div className={styles.stepIndicatorRoot}>
      {STEPS.map((label, i) => {
        const done = i < currentStep;
        const active = i === currentStep;
        const rejected = isChangeReq && active;
        let dotColor = 'var(--mx-border-strong)';
        let dotBg = 'var(--mx-surface)';
        if (done) { dotColor = 'var(--mx-green-600)'; dotBg = 'var(--mx-green-600)'; }
        else if (rejected) { dotColor = 'var(--mx-brand)'; dotBg = 'var(--mx-brand)'; }
        else if (active) { dotColor = 'var(--mx-blue-600)'; dotBg = 'var(--mx-blue-600)'; }

        return (
          <div key={label} className={`${styles.stepItem} ${i < STEPS.length - 1 ? '' : styles.stepItemLast}`}>
            <div className={styles.stepDotCol}>
              <div className={styles.stepDot} style={{
                border: `2px solid ${dotColor}`, background: dotBg,
                color: done || active || rejected ? 'var(--mx-surface)' : 'var(--mx-ink-faint)',
              }}>
                {done ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--mx-surface)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                ) : rejected ? '!' : (i + 1)}
              </div>
              <span className={styles.stepLabel} style={{ fontWeight: active || done ? 700 : 500, color: active ? dotColor : 'var(--mx-ink-faint)' }}>{label}</span>
            </div>
            {i < STEPS.length - 1 && (
              <div className={styles.stepConnector} style={{ background: done ? 'var(--mx-green-600)' : 'var(--mx-border-strong)' }} />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Shared header for an opened sheet (Pending review and Approved view). */
function SheetDetailHeader({
  sheet,
  cfg,
  total,
  totalWords,
  entryCount,
  companyPaid
}: {
  sheet: ReimbursementSheetRecord;
  cfg: { label: string; color: string; bg: string; step: number };
  total: number;
  totalWords: string;
  entryCount: number;
  companyPaid: number | null;
}) {
  const initials = (sheet.creator_name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('');
  return (
    <>
      <div className={styles.sdHead}>
        <span className={styles.sdAvatar} aria-hidden="true">{initials}</span>
        <div className={styles.sdIdentity}>
          <div className={styles.sdName}>{sheet.creator_name}</div>
          <div className={styles.sdMeta}>
            {[sheet.creator_employee_id, sheet.creator_department, sheet.sheet_code].filter(Boolean).join(' · ')}
          </div>
        </div>
        <span className={styles.sdStatus} style={{ color: cfg.color, background: cfg.bg, borderColor: `${cfg.color}33` }}>
          {statusLabel(cfg, sheet.status, sheet.manager_name)}
        </span>
      </div>

      <div className={styles.sdStats}>
        <div className={`${styles.sdStat} ${styles.sdStatPrimary}`}>
          <div className={styles.sdStatLabel}>Reimbursement total</div>
          <div className={styles.sdStatValue}>₹{total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
          {totalWords && <div className={styles.sdStatHint}>{totalWords}</div>}
        </div>
        <div className={styles.sdStat}>
          <div className={styles.sdStatLabel}>Period</div>
          <div className={styles.sdStatValue}>{MONTHS[sheet.month - 1]} {sheet.year}</div>
        </div>
        <div className={styles.sdStat}>
          <div className={styles.sdStatLabel}>Bill entries</div>
          <div className={styles.sdStatValue}>{entryCount}</div>
        </div>
        {companyPaid !== null && companyPaid > 0 && (
          <div className={styles.sdStat}>
            <div className={styles.sdStatLabel}>Company paid</div>
            <div className={`${styles.sdStatValue} ${styles.sdStatBlue}`}>₹{companyPaid.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
            <div className={styles.sdStatHint}>Not in reimbursement</div>
          </div>
        )}
      </div>

      <div className={styles.sdSteps}>
        <StepIndicator currentStep={cfg.step} status={sheet.status} />
      </div>
    </>
  );
}

/** Who acted on the sheet, in order — manager, HR, accounts. */
function ApprovalTrail({ sheet }: { sheet: ReimbursementSheetRecord }) {
  const items = [
    sheet.manager_name
      ? { who: 'Manager', name: sheet.manager_name, at: sheet.manager_action_at, note: sheet.manager_remarks ? `“${sheet.manager_remarks}”` : '' }
      : null,
    sheet.hr_reviewer_name
      ? { who: 'HR', name: sheet.hr_reviewer_name, at: sheet.hr_reviewed_at, note: sheet.hr_remarks ? `“${sheet.hr_remarks}”` : '' }
      : null,
    sheet.accounts_handler_name
      ? { who: 'Accounts', name: sheet.accounts_handler_name, at: sheet.accounts_completed_at, note: sheet.payment_reference ? `Ref: ${sheet.payment_reference}` : '' }
      : null
  ].filter(Boolean) as { who: string; name: string; at: string | null; note: string }[];
  if (items.length === 0) return null;
  return (
    <div className={styles.sdTrail}>
      {items.map((it) => (
        <div key={it.who} className={styles.sdTrailItem}>
          <span className={styles.sdTrailDot} aria-hidden="true" />
          <div className={styles.sdTrailBody}>
            <div className={styles.sdTrailTop}>
              <span className={styles.sdTrailWho}>{it.who}</span>
              <span className={styles.sdTrailName}>{it.name}</span>
              {it.at && <span className={styles.sdTrailDate}>{formatDate(it.at)}</span>}
            </div>
            {it.note && <div className={styles.sdTrailNote}>{it.note}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function ReimbursementView({ currentUser }: Props) {
  const now = useMemo(() => new Date(), []);
  // The organization's logo for the expense voucher PDF.
  const branding = useOrgBranding();
  const toast = useToast();
  // Opens on the current, still-running month by default — bills get logged
  // as they happen. New entries can also go against the month right before
  // it (catching up once it's just closed) — see lib/reimbursementPeriod.ts.
  // The selector below can still navigate elsewhere to review or correct an
  // older sheet.
  const claimableMonth = useMemo(() => lastClaimableMonth(now), [now]);
  const [year, setYear] = usePersistentFilter('reimbursement.my.year', now.getFullYear());
  const [month, setMonth] = usePersistentFilter('reimbursement.my.month', now.getMonth() + 1);
  // Guards the "new entries locked to {month}" hint below, which renders
  // now/claimableMonth directly as text — `now` is a fresh Date on every
  // render pass (the useMemo above still runs once during SSR and again
  // during hydration), so the server's clock/timezone can legitimately
  // read a different month than the browser's right at the UTC/IST
  // boundary this app's users sit across. Rendering that text before the
  // client has actually mounted is what throws React's hydration error
  // #418 ("text content did not match"); waiting one tick avoids it.
  const [hasMounted, setHasMounted] = useState(false);
  useEffect(() => setHasMounted(true), []);
  const [records, setRecords] = useState<ReimbursementRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalInWords, setTotalInWords] = useState('');
  // Bills someone else added that name this viewer. Kept OUT of records on
  // purpose — records drives the Monthly Total, the entry count, the empty
  // state and the Submit/Export gates, and folding other people's bills into
  // all of those is the bug being fixed here.
  const [companionNotices, setCompanionNotices] = useState<{ id: string; date: string; description: string; claimedByName: string }[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [showBulkForm, setShowBulkForm] = useState(false);
  // The form sits above the entries table in the page, so clicking Edit on a
  // row reached by scrolling down otherwise repopulates and reveals a form
  // the person can't see without scrolling back up themselves — it looks
  // like the click did nothing. Scrolled into view whenever it opens or
  // switches to a different entry, matching the only two ways showForm/editId
  // change (see the Edit button and the "+ Add Entry" button).
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [guestNameInput, setGuestNameInput] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);

  const [sheet, setSheet] = useState<ReimbursementSheetRecord | null>(null);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionRemarks, setActionRemarks] = useState('');
  const [paymentRef, setPaymentRef] = useState('');

  const [tab, setTab] = usePersistentFilter<'my' | 'pending' | 'approved'>('reimbursement.main.tab', 'my');
  const [pendingSheets, setPendingSheets] = useState<ReimbursementSheetRecord[]>([]);
  const [pendingLoading, setPendingLoading] = useState(false);
  const [selectedPending, setSelectedPending] = useState<ReimbursementSheetRecord | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [pendingRecords, setPendingRecords] = useState<ReimbursementRecord[]>([]);
  const [pendingTotal, setPendingTotal] = useState(0);
  const [pendingTotalInWords, setPendingTotalInWords] = useState('');
  const [pendingAdminRecords, setPendingAdminRecords] = useState<ReimbursementRecord[]>([]);
  const [pendingAdminTotal, setPendingAdminTotal] = useState(0);
  const [pendingDetailLoading, setPendingDetailLoading] = useState(false);

  const [approvedSheets, setApprovedSheets] = useState<ReimbursementSheetRecord[]>([]);
  const [approvedLoading, setApprovedLoading] = useState(false);
  const [selectedApproved, setSelectedApproved] = useState<ReimbursementSheetRecord | null>(null);
  const [approvedRecords, setApprovedRecords] = useState<ReimbursementRecord[]>([]);
  const [approvedTotal, setApprovedTotal] = useState(0);
  const [approvedAdminRecords, setApprovedAdminRecords] = useState<ReimbursementRecord[]>([]);
  const [approvedAdminTotal, setApprovedAdminTotal] = useState(0);
  const [approvedTotalInWords, setApprovedTotalInWords] = useState('');
  const [approvedDetailLoading, setApprovedDetailLoading] = useState(false);

  const [editingAmountId, setEditingAmountId] = useState<string | null>(null);
  const [editingAmountValue, setEditingAmountValue] = useState('');
  const [editingAmountLoading, setEditingAmountLoading] = useState(false);

  const [deadlineInfo, setDeadlineInfo] = useState<ReimbursementDeadlineInfo | null>(null);
  const [extendDay, setExtendDay] = useState('');
  const [extendingDeadline, setExtendingDeadline] = useState(false);
  const [showExtendForm, setShowExtendForm] = useState(false);

  // Role Management's isPrivileged flag, resolved server-side — NOT
  // re-derived from role name, since an admin can toggle a role's
  // privileged status independently of what the role is called.
  const isPrivileged = currentUser.isPrivileged;
  // Eligible to review sheets (Pending/Approved tabs) — admin/superadmin, OR
  // a department manager (any department, incl. HR/Accounts), resolved
  // server-side with the SAME listDepartmentManagers() check the backend
  // (/api/reimbursement/sheet/pending) already uses. Deliberately broader
  // than isPrivileged: a plain department manager (e.g. a technical-manager)
  // is not "privileged" (no /admin/* access) but must still see reimbursement
  // sheets awaiting their approval — gating these tabs behind isPrivileged
  // hid them from every non-admin manager even though the API already
  // scoped the data correctly for them.
  const isReviewer = currentUser.isReviewer;
  const isHr = currentUser.role === 'hr';
  const canSeeAdminEntries = ['superadmin', 'admin', 'hr', 'accounts'].includes(currentUser.role);
  const myUserId = useMemo(() => users.find((u) => u.username === currentUser.username)?.id || '', [users, currentUser.username]);

  const sheetStatus = sheet?.status || 'draft';
  const canEdit = ['draft', 'manager_change_requested', 'hr_change_requested'].includes(sheetStatus);
  // Brand-new bills only go against the current month or the one right
  // before it — the same rule the server enforces
  // (lib/reimbursementPeriod.ts). A sheet already sent back for correction
  // is exempt regardless of its month, or a requested fix could become
  // permanently impossible to make; editing/deleting an entry that already
  // exists is unaffected either way — this only governs the "+Add Entry"/
  // "+Add Multiple" buttons below.
  const isAddWindowMonth = isWithinAddWindow(year, month, now);
  const canAddNewEntries = canEdit && (isAddWindowMonth || sheetStatus === 'manager_change_requested' || sheetStatus === 'hr_change_requested');

  const fetchRecords = useCallback(() => {
    setLoading(true);
    fetch(`/api/reimbursement?year=${year}&month=${month}`)
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        if (data) {
          setRecords(data.records ?? []);
          setTotal(data.total ?? 0);
          setTotalInWords(data.totalInWords ?? '');
          setCompanionNotices(data.companionNotices ?? []);
        }
      })
      .finally(() => setLoading(false));
  }, [year, month]);

  const fetchSheet = useCallback(() => {
    setSheetLoading(true);
    fetch(`/api/reimbursement/sheet?year=${year}&month=${month}`)
      .then((r) => r.ok ? r.json() : null)
      .then((data) => { if (data?.id) setSheet(data); else setSheet(null); })
      .finally(() => setSheetLoading(false));
  }, [year, month]);

  useEffect(() => { fetchRecords(); fetchSheet(); }, [fetchRecords, fetchSheet]);

  const fetchDeadline = useCallback(() => {
    fetch('/api/reimbursement/deadline')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (data) setDeadlineInfo(data); })
      .catch(() => {});
  }, []);

  useEffect(() => { fetchDeadline(); }, [fetchDeadline]);

  async function handleExtendDeadline() {
    const day = Number(extendDay);
    if (!Number.isFinite(day) || day < 1 || day > 31) {
      toast.error('Enter a valid day of month (1-31).');
      return;
    }
    setExtendingDeadline(true);
    try {
      const response = await fetch('/api/reimbursement/deadline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ day })
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(data?.error || 'Could not extend the deadline.');
        return;
      }
      setDeadlineInfo(data);
      setShowExtendForm(false);
      setExtendDay('');
      toast.success(`Deadline extended to day ${data.day} of this month.`);
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setExtendingDeadline(false);
    }
  }

  useEffect(() => {
    fetchCached('/api/users/lite')
      .then((data) => setUsers(Array.isArray(data) ? data : []))
      .catch(() => setUsers([]));
  }, []);

  const fetchPending = useCallback(() => {
    setPendingLoading(true);
    fetch('/api/reimbursement/sheet/pending')
      .then((r) => r.ok ? r.json() : null)
      .then((data) => { if (data?.sheets) setPendingSheets(data.sheets); })
      .finally(() => setPendingLoading(false));
  }, []);

  useEffect(() => { if (isReviewer) fetchPending(); }, [fetchPending, isReviewer]);
  useEffect(() => { if (isReviewer && tab === 'pending') fetchPending(); }, [tab, fetchPending, isReviewer]);

  // Pending Approvals tab — search, filters and paging over the queue.
  const [pendingSearch, setPendingSearch] = usePersistentFilter('reimbursement.pending.search', '');
  const [pendingStatusFilter, setPendingStatusFilter] = usePersistentFilter<string[]>('reimbursement.pending.status', []);
  const [pendingPeriodFilter, setPendingPeriodFilter] = usePersistentFilter<string[]>('reimbursement.pending.period', []);

  const pendingStatusOptions = useMemo(
    () =>
      [...new Set(pendingSheets.map((s) => s.status))].map((status) => ({
        value: status,
        label: (STATUS_CONFIG[status] || STATUS_CONFIG.draft).label
      })),
    [pendingSheets]
  );

  const pendingPeriodOptions = useMemo(() => {
    const seen = new Map<string, { y: number; m: number }>();
    pendingSheets.forEach((s) => seen.set(`${s.year}-${String(s.month).padStart(2, '0')}`, { y: s.year, m: s.month }));
    return [...seen.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, { y, m }]) => ({ value: key, label: `${MONTHS[m - 1]} ${y}` }));
  }, [pendingSheets]);

  const filteredPending = useMemo(() => {
    const q = pendingSearch.trim().toLowerCase();
    return pendingSheets.filter((s) => {
      const period = `${s.year}-${String(s.month).padStart(2, '0')}`;
      if (pendingStatusFilter.length && !pendingStatusFilter.includes(s.status)) return false;
      if (pendingPeriodFilter.length && !pendingPeriodFilter.includes(period)) return false;
      if (!q) return true;
      return [s.creator_name, s.creator_employee_id, s.creator_department, s.sheet_code, `${MONTHS[s.month - 1]} ${s.year}`]
        .some((v) => (v || '').toString().toLowerCase().includes(q));
    });
  }, [pendingSheets, pendingSearch, pendingStatusFilter, pendingPeriodFilter]);

  const pendingPager = usePagination(filteredPending, 10);

  const pendingStats = useMemo(
    () => ({
      awaitingManager: pendingSheets.filter((s) => s.status === 'submitted').length,
      awaitingHr: pendingSheets.filter((s) => s.status === 'manager_approved').length,
      stale: pendingSheets.filter((s) => monthsBehind(s.year, s.month, now) >= STALE_MONTHS_THRESHOLD).length,
      total: pendingSheets.reduce((sum, s) => sum + (s.total_amount || 0), 0)
    }),
    [pendingSheets, now]
  );

  const pendingColumns: TableColumn<ReimbursementSheetRecord>[] = [
    {
      key: 'employee',
      header: 'Employee',
      render: (s) => (
        <div className={styles.apPerson}>
          <span className={styles.apAvatar} aria-hidden="true">
            {(s.creator_name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('')}
          </span>
          <span className={styles.apPersonText}>
            <span className={styles.apName}>{s.creator_name}</span>
            <span className={styles.apSub}>
              {[s.creator_employee_id, s.creator_department].filter(Boolean).join(' · ') || '—'}
            </span>
          </span>
        </div>
      )
    },
    {
      key: 'period',
      header: 'Period',
      render: (s) => {
        const behind = monthsBehind(s.year, s.month, now);
        return (
          <div className={styles.apPersonText}>
            <span className={styles.apName}>
              {MONTHS[s.month - 1]} {s.year}
              {behind >= STALE_MONTHS_THRESHOLD && <span className={styles.staleBadge}>{behind}+ months pending</span>}
            </span>
            <span className={styles.apSub}>{s.sheet_code}</span>
          </div>
        );
      }
    },
    { key: 'entries', header: 'Entries', headerClassName: styles.textRight, cellClassName: styles.textRight, render: (s) => s.entry_count },
    {
      key: 'amount',
      header: 'Amount',
      headerClassName: styles.textRight,
      cellClassName: `${styles.textRight} ${styles.amountStrong}`,
      render: (s) => `₹${s.total_amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
    },
    {
      key: 'status',
      header: 'Status',
      render: (s) => {
        const cfg = STATUS_CONFIG[s.status] || STATUS_CONFIG.draft;
        return (
          <span className={styles.apStatus} style={{ color: cfg.color, background: cfg.bg }}>
            {statusLabel(cfg, s.status, s.manager_name)}
          </span>
        );
      }
    },
    {
      key: 'open',
      header: '',
      render: (s) => (
        <CommonButton variant="link" size="sm" onClick={(e) => { e.stopPropagation(); openPendingSheet(s); }}>
          Review
        </CommonButton>
      )
    }
  ];

  function openPendingSheet(s: ReimbursementSheetRecord) {
    setSelectedPending(s);
    setPendingDetailLoading(true);
    setPendingRecords([]);
    setPendingAdminRecords([]);
    setPendingAdminTotal(0);
    setActionRemarks('');
    setPaymentRef('');
    // Cleared with every other per-sheet field: a half-typed confirmation
    // must not follow the reviewer to the next claim. The button also
    // compares the typed code against THIS sheet's code, so a leftover value
    // could never arm the wrong row — but leaving one employee's reason
    // sitting in the box while another employee's claim is on screen invites
    // exactly the mistake this panel is built to prevent.
    setDeleteConfirm('');
    setDeleteReason('');
    fetch(`/api/reimbursement/sheet/${s.id}/entries`)
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        if (data) {
          setPendingRecords(data.records ?? []);
          setPendingTotal(data.total ?? 0);
          setPendingTotalInWords(data.totalInWords ?? '');
          setPendingAdminRecords(data.adminRecords ?? []);
          setPendingAdminTotal(data.adminTotal ?? 0);
          if (data.sheet) setSelectedPending(data.sheet);
        }
      })
      .finally(() => setPendingDetailLoading(false));
  }

  const fetchApproved = useCallback(() => {
    setApprovedLoading(true);
    fetch('/api/reimbursement/sheet/approved')
      .then((r) => r.ok ? r.json() : null)
      .then((data) => { if (data?.sheets) setApprovedSheets(data.sheets); })
      .finally(() => setApprovedLoading(false));
  }, []);

  useEffect(() => { if (tab === 'approved') fetchApproved(); }, [tab, fetchApproved]);

  // Runs after the form has actually mounted/updated (editId changes in the
  // same state batch that opens it), not inside startEdit itself — the form
  // is conditionally rendered, so formRef.current is still null at the point
  // startEdit sets showForm/editId.
  useEffect(() => {
    if (showForm) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [showForm, editId]);

  // Approved tab — search, filters and paging over the approved sheet list.
  const [approvedSearch, setApprovedSearch] = usePersistentFilter('reimbursement.approved.search', '');
  const [approvedStatusFilter, setApprovedStatusFilter] = usePersistentFilter<string[]>('reimbursement.approved.status', []);
  const [approvedPeriodFilter, setApprovedPeriodFilter] = usePersistentFilter<string[]>('reimbursement.approved.period', []);

  const approvedStatusOptions = useMemo(
    () =>
      [...new Set(approvedSheets.map((s) => s.status))].map((status) => ({
        value: status,
        label: (STATUS_CONFIG[status] || STATUS_CONFIG.draft).label
      })),
    [approvedSheets]
  );

  const approvedPeriodOptions = useMemo(() => {
    const seen = new Map<string, { y: number; m: number }>();
    approvedSheets.forEach((s) => seen.set(`${s.year}-${String(s.month).padStart(2, '0')}`, { y: s.year, m: s.month }));
    return [...seen.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, { y, m }]) => ({ value: key, label: `${MONTHS[m - 1]} ${y}` }));
  }, [approvedSheets]);

  const filteredApproved = useMemo(() => {
    const q = approvedSearch.trim().toLowerCase();
    return approvedSheets.filter((s) => {
      const period = `${s.year}-${String(s.month).padStart(2, '0')}`;
      if (approvedStatusFilter.length && !approvedStatusFilter.includes(s.status)) return false;
      if (approvedPeriodFilter.length && !approvedPeriodFilter.includes(period)) return false;
      if (!q) return true;
      return [s.creator_name, s.creator_employee_id, s.creator_department, s.sheet_code, `${MONTHS[s.month - 1]} ${s.year}`]
        .some((v) => (v || '').toString().toLowerCase().includes(q));
    });
  }, [approvedSheets, approvedSearch, approvedStatusFilter, approvedPeriodFilter]);

  const approvedPager = usePagination(filteredApproved, 10);

  const approvedStats = useMemo(
    () => ({
      paid: approvedSheets.filter((s) => s.status === 'payment_done').length,
      awaitingPayment: approvedSheets.filter((s) => s.status !== 'payment_done').length,
      total: approvedSheets.reduce((sum, s) => sum + (s.total_amount || 0), 0)
    }),
    [approvedSheets]
  );

  const approvedColumns: TableColumn<ReimbursementSheetRecord>[] = [
    {
      key: 'employee',
      header: 'Employee',
      render: (s) => (
        <div className={styles.apPerson}>
          <span className={styles.apAvatar} aria-hidden="true">
            {(s.creator_name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('')}
          </span>
          <span className={styles.apPersonText}>
            <span className={styles.apName}>{s.creator_name}</span>
            <span className={styles.apSub}>
              {[s.creator_employee_id, s.creator_department].filter(Boolean).join(' · ') || '—'}
            </span>
          </span>
        </div>
      )
    },
    {
      key: 'period',
      header: 'Period',
      render: (s) => (
        <div className={styles.apPersonText}>
          <span className={styles.apName}>{MONTHS[s.month - 1]} {s.year}</span>
          <span className={styles.apSub}>{s.sheet_code}</span>
        </div>
      )
    },
    { key: 'entries', header: 'Entries', headerClassName: styles.textRight, cellClassName: styles.textRight, render: (s) => s.entry_count },
    {
      key: 'amount',
      header: 'Amount',
      headerClassName: styles.textRight,
      cellClassName: `${styles.textRight} ${styles.amountStrong}`,
      render: (s) => `₹${s.total_amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
    },
    {
      key: 'status',
      header: 'Status',
      render: (s) => {
        const cfg = STATUS_CONFIG[s.status] || STATUS_CONFIG.draft;
        return (
          <span className={styles.apStatus} style={{ color: cfg.color, background: cfg.bg }}>
            {statusLabel(cfg, s.status, s.manager_name)}
          </span>
        );
      }
    },
    {
      key: 'open',
      header: '',
      render: (s) => (
        <CommonButton variant="link" size="sm" onClick={(e) => { e.stopPropagation(); openApprovedSheet(s); }}>
          View
        </CommonButton>
      )
    }
  ];

  function openApprovedSheet(s: ReimbursementSheetRecord) {
    setSelectedApproved(s);
    setApprovedDetailLoading(true);
    setApprovedRecords([]);
    setApprovedAdminRecords([]);
    setApprovedAdminTotal(0);
    fetch(`/api/reimbursement/sheet/${s.id}/entries`)
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        if (data) {
          setApprovedRecords(data.records ?? []);
          setApprovedTotal(data.total ?? 0);
          setApprovedTotalInWords(data.totalInWords ?? '');
          setApprovedAdminRecords(data.adminRecords ?? []);
          setApprovedAdminTotal(data.adminTotal ?? 0);
          if (data.sheet) setSelectedApproved(data.sheet);
        }
      })
      .finally(() => setApprovedDetailLoading(false));
  }

  // Permanently deletes an approved-but-unpaid claim (super admin only). The
  // confirmation is a typed sheet code rather than an OK button: this erases
  // the employee's bills outright with no undo, so it should be impossible to
  // do by reflex or on the wrong row.
  async function handleDeleteSheet(sheetId: string, sheetCode: string) {
    if (!deleteReason.trim()) { toast.error('Give a reason — it is the only record that will survive.'); return; }
    if (deleteConfirm.trim() !== sheetCode) { toast.error(`Type ${sheetCode} exactly to confirm.`); return; }
    setDeleting(true);
    try {
      const res = await fetch(`/api/reimbursement/sheet/${sheetId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmSheetCode: deleteConfirm.trim(), reason: deleteReason.trim() })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) { toast.error(data?.error || 'Could not delete this claim.'); return; }
      toast.success(`${sheetCode} deleted — ${data?.entriesDeleted ?? 0} entr${data?.entriesDeleted === 1 ? 'y' : 'ies'} removed.`);
      setSelectedPending(null);
      setPendingRecords([]);
      setDeleteConfirm('');
      setDeleteReason('');
      fetchPending();
    } catch {
      toast.error('Could not reach the server.');
    } finally {
      setDeleting(false);
    }
  }

  async function handlePendingAction(endpoint: string, body: Record<string, unknown>) {
    if (!selectedPending) return;
    setActionLoading(true);
    try {
      const res = await fetch(`/api/reimbursement/sheet/${selectedPending.id}/${endpoint}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) { toast.error(data?.error || 'Action failed.'); return; }
      toast.success('Action completed.');
      setSelectedPending(null);
      setPendingRecords([]);
      setActionRemarks('');
      setPaymentRef('');
      fetchPending();
    } finally {
      setActionLoading(false);
    }
  }

  const dateMin = `${year}-${String(month).padStart(2, '0')}-01`;
  const dateMax = `${year}-${String(month).padStart(2, '0')}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;

  // A month can only be claimed once it is over — the same rule the submit
  // route enforces, from the same module, so the button and the server can
  // never disagree. Entering bills for the running month stays open; it is
  // only the submission that waits for the month to end.
  const periodCheck = useMemo(() => checkSubmittablePeriod(year, month), [year, month]);

  const amountInWords = useMemo(() => {
    const n = Number(form.amount);
    return n > 0 ? numberToIndianWords(n) : '';
  }, [form.amount]);

  async function handleUpload(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('folder', 'reimbursement');
      for (let i = 0; i < files.length; i++) fd.append('files', files[i]);
      const res = await fetch('/api/uploads', { method: 'POST', body: fd });
      const data = await res.json().catch(() => null);
      if (!res.ok) { toast.error(data?.error || 'Upload failed. Please try again.'); return; }
      if (data?.urls) setForm((f) => ({ ...f, attachmentUrls: [...f.attachmentUrls, ...data.urls] }));
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.date || !form.descriptionType || !form.amount) { toast.error('Date, description and amount are required.'); return; }
    if (form.descriptionType === 'Other' && !form.description.trim()) { toast.error('Please enter the description for "Other".'); return; }
    if (form.descriptionType === 'Conveyance' && !form.vehicleType) { toast.error('Please select vehicle type (2 Wheeler or 4 Wheeler).'); return; }
    if (form.descriptionType === 'Conveyance' && (!form.fromLocation.trim() || !form.toLocation.trim())) { toast.error('From and To are required for Conveyance.'); return; }
    if (form.descriptionType === 'Conveyance' && form.vehicleType !== 'Cab' && !form.kilometers) { toast.error('Kilometers is required for 2 Wheeler / 4 Wheeler.'); return; }
    if (!form.employeeIds.length) { toast.error('Add at least yourself.'); return; }
    const attachmentOptional = form.descriptionType === 'Conveyance' && (form.vehicleType === '2 Wheeler' || form.vehicleType === '4 Wheeler');
    if (!attachmentOptional && !form.attachmentUrls.length) { toast.error('Please attach at least one bill proof.'); return; }

    const fullDescription = form.descriptionType === 'Conveyance' && form.vehicleType
      ? `Conveyance (${form.vehicleType})`
      : form.descriptionType === 'Other'
        ? form.description.trim()
        : form.descriptionType;

    setSaving(true);
    try {
      const payload = {
        date: form.date,
        description: fullDescription,
        employeeIds: form.employeeIds,
        guestNames: form.guestNames,
        fromLocation: form.fromLocation,
        toLocation: form.toLocation,
        kilometers: Number(form.kilometers) || 0,
        amount: Number(form.amount),
        modeOfPayment: form.modeOfPayment,
        attachmentUrls: form.attachmentUrls
      };

      const url = editId ? `/api/reimbursement/${editId}` : '/api/reimbursement';
      const method = editId ? 'PUT' : 'POST';
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const resData = await res.json().catch(() => null);
      if (!res.ok) { toast.error(resData?.error || 'Could not save. Please try again.'); return; }
      toast.success(editId ? 'Entry updated.' : 'Entry added.');
      setForm({ ...EMPTY_FORM });
      setEditId(null);
      setShowForm(false);
      setGuestNameInput('');
      fetchRecords();
      fetchSheet();
    } finally {
      setSaving(false);
    }
  }

  function startEdit(rec: ReimbursementRecord) {
    if (!canEdit) { toast.error('Cannot edit — sheet has been submitted for approval.'); return; }
    const vehicleMatch = rec.description.match(/^Conveyance \((2 Wheeler|4 Wheeler)\)$/);
    let descType: string;
    let vehicle = '';
    if (vehicleMatch) { descType = 'Conveyance'; vehicle = vehicleMatch[1]; }
    else { const knownType = DESCRIPTION_OPTIONS.find((o) => o !== 'Other' && rec.description === o); descType = knownType || (rec.description ? 'Other' : ''); }
    setForm({
      date: rec.date,
      descriptionType: descType,
      description: descType && descType !== 'Other' ? '' : rec.description,
      employeeIds: rec.employee_ids,
      guestNames: rec.guest_names,
      fromLocation: rec.from_location,
      toLocation: rec.to_location,
      kilometers: rec.kilometers ? String(rec.kilometers) : '',
      amount: String(rec.amount),
      modeOfPayment: rec.mode_of_payment,
      attachmentUrls: rec.attachment_urls,
      vehicleType: vehicle,
    });
    setEditId(rec.id);
    setShowForm(true);
    setGuestNameInput('');
  }

  function addGuest() {
    const name = guestNameInput.trim();
    if (!name) return;
    if (form.guestNames.some((g) => g.toLowerCase() === name.toLowerCase())) { setGuestNameInput(''); return; }
    setForm((f) => ({ ...f, guestNames: [...f.guestNames, name] }));
    setGuestNameInput('');
  }

  async function handleDelete(id: string) {
    if (!canEdit) { toast.error('Cannot delete — sheet has been submitted for approval.'); return; }
    if (!confirm('Delete this reimbursement entry?')) return;
    const res = await fetch(`/api/reimbursement/${id}`, { method: 'DELETE' });
    if (res.ok) { toast.success('Entry deleted.'); fetchRecords(); fetchSheet(); }
    else toast.error('Could not delete.');
  }

  function cancelForm() {
    setForm({ ...EMPTY_FORM });
    setEditId(null);
    setShowForm(false);
    setGuestNameInput('');
  }

  async function downloadVoucher(sheetId: string) {
    try {
      const res = await fetch(`/api/reimbursement/sheet/${sheetId}/voucher`);
      if (!res.ok) { toast.error('Failed to load voucher data.'); return; }
      const data = await res.json();
      if (!data.records?.length) { toast.error('No entries to export.'); return; }
      const { generateExpenseVoucherPdf } = await import('@/lib/expenseVoucherPdf');
      await generateExpenseVoucherPdf(data, branding);
      toast.success('Expense Voucher downloaded.');
    } catch (error) {
      console.error('Voucher export error:', error);
      toast.error('Failed to export voucher.');
    }
  }

  async function handleHrAmountEdit(recId: string) {
    const amt = Number(editingAmountValue);
    if (!amt || amt <= 0) { toast.error('Enter a valid amount.'); return; }
    setEditingAmountLoading(true);
    try {
      const res = await fetch(`/api/reimbursement/${recId}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: amt }),
      });
      if (!res.ok) { const e = await res.json().catch(() => null); toast.error(e?.error || 'Failed to update amount.'); return; }
      toast.success('Amount updated.');
      setEditingAmountId(null);
      if (selectedPending) openPendingSheet(selectedPending);
    } catch { toast.error('Failed to update amount.'); }
    finally { setEditingAmountLoading(false); }
  }

  async function handleSheetAction(endpoint: string, body: Record<string, unknown>) {
    if (!sheet) return;
    setActionLoading(true);
    try {
      const res = await fetch(`/api/reimbursement/sheet/${sheet.id}/${endpoint}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) { toast.error(data?.error || 'Action failed.'); return; }
      toast.success('Action completed.');
      setSheet(data);
      setActionRemarks('');
      setPaymentRef('');
    } finally {
      setActionLoading(false);
    }
  }

  const statusCfg = STATUS_CONFIG[sheetStatus] || STATUS_CONFIG.draft;

  return (
    <AppShell
      // The Pending/Approved lists fit the screen: the table scrolls inside and its pager stays pinned at the bottom.
      fillPage={isReviewer && ((tab === 'pending' && !selectedPending) || (tab === 'approved' && !selectedApproved))}
      title="Reimbursement"
      subtitle="Submit and track monthly expense reimbursement bills.">
      {/* Tabs */}
      <div className={styles.mainTabBar}>
        <button type="button" onClick={() => { setTab('my'); setSelectedPending(null); }} className={`${styles.mainTabBtn} ${tab === 'my' ? styles.mainTabBtnActive : ''}`}>
          My Sheet
        </button>
        {isReviewer && (
          <button type="button" onClick={() => setTab('pending')} className={`${styles.mainTabBtn} ${styles.mainTabBtnBadged} ${tab === 'pending' ? styles.mainTabBtnActive : ''}`}>
            Pending Approvals
            {pendingSheets.length > 0 && (
              <span className={styles.mainTabBadge}>
                {pendingSheets.length}
              </span>
            )}
          </button>
        )}
        {isReviewer && (
          <button type="button" onClick={() => setTab('approved')} className={`${styles.mainTabBtn} ${tab === 'approved' ? styles.mainTabBtnActive : ''}`}>
            Approved
          </button>
        )}
      </div>

      {tab === 'my' && (
        <>
      {deadlineInfo && (
        <div className={historyStyles.status} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
          <span>
            {deadlineInfo.day === null
              ? 'No submission deadline is currently set for this month.'
              : `Submission deadline this month: day ${deadlineInfo.day}${deadlineInfo.extended ? ` (extended${deadlineInfo.extendedByName ? ` by ${deadlineInfo.extendedByName}` : ''})` : ''}.`}
          </span>
          {deadlineInfo.canExtend && !showExtendForm && (
            <CommonButton size="sm" onClick={() => { setShowExtendForm(true); setExtendDay(deadlineInfo.day ? String(deadlineInfo.day) : ''); }}>
              Extend this month&apos;s deadline
            </CommonButton>
          )}
          {deadlineInfo.canExtend && showExtendForm && (
            <>
              <input
                type="number"
                min={1}
                max={31}
                className={calcStyles.formControl}
                style={{ width: 90 }}
                placeholder="Day"
                value={extendDay}
                onChange={(e) => setExtendDay(e.target.value)}
              />
              <CommonButton variant="primary" size="sm" loading={extendingDeadline} loadingLabel="Saving…" onClick={handleExtendDeadline}>
                Save
              </CommonButton>
              <CommonButton size="sm" onClick={() => { setShowExtendForm(false); setExtendDay(''); }}>Cancel</CommonButton>
            </>
          )}
        </div>
      )}
      {/* Toolbar */}
      <div className={historyStyles.toolbar}>
        <Select auto aria-label="Month" className={styles.selectMonth} value={month} onChange={(e) => { setMonth(Number(e.target.value)); setForm((f) => ({ ...f, date: '' })); setShowForm(false); setShowBulkForm(false); cancelForm(); }}>
          {MONTHS.map((m, i) => <option key={i} value={i + 1}>{m}</option>)}
        </Select>
        <Select auto aria-label="Year" className={styles.selectYear} value={year} onChange={(e) => { setYear(Number(e.target.value)); setForm((f) => ({ ...f, date: '' })); setShowForm(false); setShowBulkForm(false); cancelForm(); }}>
          {Array.from({ length: 5 }, (_, i) => now.getFullYear() - 2 + i).map((y) => <option key={y} value={y}>{y}</option>)}
        </Select>
        {canAddNewEntries && (
          <CommonButton variant={showForm ? 'secondary' : 'primary'} leadingIcon={showForm ? undefined : <Plus />} onClick={() => { setShowForm((v) => !v); setShowBulkForm(false); if (showForm) cancelForm(); else { setEditId(null); setForm({ ...EMPTY_FORM, employeeIds: myUserId ? [myUserId] : [] }); setGuestNameInput(''); } }}>
            {showForm ? 'Cancel' : 'Add Entry'}
          </CommonButton>
        )}
        {canAddNewEntries && (
          <CommonButton leadingIcon={showBulkForm ? undefined : <Plus />} onClick={() => { setShowBulkForm((v) => !v); setShowForm(false); cancelForm(); }}>
            {showBulkForm ? 'Cancel' : 'Add Multiple'}
          </CommonButton>
        )}
        {canEdit && !canAddNewEntries && hasMounted && (
          <span className={styles.addLockedHint}>
            New entries can only be added for {MONTHS[now.getMonth()]} {now.getFullYear()} or {MONTHS[claimableMonth.month - 1]} {claimableMonth.year}.
          </span>
        )}
        {records.length > 0 && (
          <CommonButton leadingIcon={<Download />} onClick={() => sheet && downloadVoucher(sheet.id)}>
            Export Voucher
          </CommonButton>
        )}
        <RefreshButton onRefresh={() => { fetchRecords(); fetchSheet(); }} loading={loading} label="Refresh claims" pushRight />
      </div>

      {/* Sheet status card */}
      {sheet && !sheetLoading && (
        <div className={styles.sheetStatusCard} style={{
          border: `1px solid ${statusCfg.color}33`, background: statusCfg.bg,
        }}>
          <div className={styles.sheetStatusHeaderRow}>
            <div>
              <div className={styles.sheetCode}>
                {sheet.sheet_code}
              </div>
              <div className={styles.sheetMeta}>
                {sheet.creator_name} {sheet.creator_employee_id ? `(${sheet.creator_employee_id})` : ''} &middot; {MONTHS[sheet.month - 1]} {sheet.year}
              </div>
            </div>
            <span className={styles.statusPillLg} style={{ background: statusCfg.color }}>
              {statusLabel(statusCfg, sheetStatus, sheet.manager_name)}
            </span>
          </div>

          <StepIndicator currentStep={statusCfg.step} status={sheetStatus} />

          {/* Per-stage approval dates — previously only shown to a reviewer
              (the manager-approved line inside the HR decision panel below)
              or, for payment, in the summary further down. The employee
              filing the sheet had no way to see WHEN their own manager or HR
              acted, only that they had. Shown to everyone viewing this card,
              same as the payment summary already is. */}
          {(sheet.manager_action_at || sheet.hr_reviewed_at) && (
            <div className={styles.approvalTimeline}>
              {sheet.manager_action_at && (
                <div className={styles.approvalTimelineRow}>
                  Manager approved{sheet.manager_name ? ` by ${sheet.manager_name}` : ''} on {formatDate(sheet.manager_action_at)}
                </div>
              )}
              {sheet.hr_reviewed_at && (
                <div className={styles.approvalTimelineRow}>
                  HR approved{sheet.hr_reviewer_name ? ` by ${sheet.hr_reviewer_name}` : ''} on {formatDate(sheet.hr_reviewed_at)}
                </div>
              )}
            </div>
          )}

          {/* Change request remarks */}
          {sheet.change_request_remarks && (sheetStatus === 'manager_change_requested' || sheetStatus === 'hr_change_requested') && (
            <div className={styles.changeRequestNote}>
              <strong>Changes requested{sheet.change_requested_by ? ` by ${sheet.change_requested_by}` : ''}:</strong> {sheet.change_request_remarks}
            </div>
          )}

          {/* Employee: Submit button */}
          {canEdit && sheet.created_by === currentUser.username && records.length > 0 && (
            <div className={calcStyles.mt12}>
              <CommonButton
                variant="primary"
                disabled={!periodCheck.allowed}
                loading={actionLoading}
                loadingLabel="Submitting…"
                title={periodCheck.allowed ? undefined : periodCheck.reason}
                onClick={() => handleSheetAction('submit', {})}
              >
                Submit to Manager for Approval
              </CommonButton>
              {!periodCheck.allowed ? (
                <span className={styles.submitHint}>{periodCheck.reason}</span>
              ) : sheetStatus === 'draft' && (
                <span className={styles.submitHint}>
                  This will send your {MONTHS[sheet.month - 1]} sheet (₹{total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) to your department manager.
                </span>
              )}
            </div>
          )}

          {/* Manager: Approve / Request Changes */}
          {sheetStatus === 'submitted' && sheet.created_by !== currentUser.username && (
            <div className={styles.decisionPanel}>
              <div className={`${styles.decisionPanelTitle} ${calcStyles.mb8}`}>Manager Decision</div>
              <div className={`${styles.decisionPanelMeta} ${calcStyles.mb10}`}>
                Review {sheet.creator_name}&apos;s reimbursement for {MONTHS[sheet.month - 1]} {sheet.year} — {sheet.entry_count} entries totaling ₹{sheet.total_amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </div>
              <textarea
                className={`${calcStyles.formControl} ${styles.decisionTextarea}`}
                rows={2}
                placeholder="Remarks (optional)"
                value={actionRemarks}
                onChange={(e) => setActionRemarks(e.target.value)}
              />
              <div className={styles.decisionActionsRow}>
                <CommonButton
                  variant="success"
                  loading={actionLoading}
                  loadingLabel="Processing…"
                  onClick={() => handleSheetAction('manager-decide', { decision: 'manager_approved', remarks: actionRemarks })}
                >
                  Approve
                </CommonButton>
                <CommonButton
                  variant="destructive"
                  disabled={actionLoading}
                  onClick={() => {
                    if (!actionRemarks.trim()) { toast.error('Please provide remarks for the change request.'); return; }
                    handleSheetAction('manager-decide', { decision: 'manager_change_requested', remarks: actionRemarks });
                  }}
                >
                  Request Changes
                </CommonButton>
              </div>
            </div>
          )}

          {/* HR: Approve / Request Changes */}
          {sheetStatus === 'manager_approved' && sheet.created_by !== currentUser.username && (
            <div className={styles.decisionPanel}>
              <div className={`${styles.decisionPanelTitle} ${calcStyles.mb8}`}>HR Review</div>
              <div className={`${styles.decisionPanelMeta} ${calcStyles.mb4}`}>
                {sheet.creator_name} ({sheet.creator_employee_id}) &middot; {MONTHS[sheet.month - 1]} {sheet.year} &middot; {sheet.entry_count} entries &middot; ₹{sheet.total_amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </div>
              {sheet.manager_name && (
                <div className={`${styles.decisionPanelSubMeta} ${calcStyles.mb10}`}>
                  Approved by Manager: {sheet.manager_name} {sheet.manager_action_at ? `on ${formatDate(sheet.manager_action_at)}` : ''}
                  {sheet.manager_remarks ? ` — "${sheet.manager_remarks}"` : ''}
                </div>
              )}
              <textarea
                className={`${calcStyles.formControl} ${styles.decisionTextarea}`}
                rows={2}
                placeholder="Remarks (optional)"
                value={actionRemarks}
                onChange={(e) => setActionRemarks(e.target.value)}
              />
              <div className={styles.decisionActionsRow}>
                <CommonButton
                  variant="success"
                  loading={actionLoading}
                  loadingLabel="Processing…"
                  onClick={() => handleSheetAction('hr-decide', { decision: 'hr_approved', remarks: actionRemarks })}
                >
                  Approve &amp; Forward to Accounts
                </CommonButton>
                <CommonButton
                  variant="destructive"
                  disabled={actionLoading}
                  onClick={() => {
                    if (!actionRemarks.trim()) { toast.error('Please provide remarks for the change request.'); return; }
                    handleSheetAction('hr-decide', { decision: 'hr_change_requested', remarks: actionRemarks });
                  }}
                >
                  Request Changes
                </CommonButton>
              </div>
            </div>
          )}

          {/* Accounts: Mark Payment Done */}
          {sheetStatus === 'hr_approved' && sheet.created_by !== currentUser.username && (
            <div className={styles.decisionPanel}>
              <div className={`${styles.decisionPanelTitle} ${calcStyles.mb8}`}>Accounts — Process Payment</div>
              <div className={`${styles.decisionPanelMeta} ${calcStyles.mb10}`}>
                {sheet.creator_name} ({sheet.creator_employee_id}) &middot; {MONTHS[sheet.month - 1]} {sheet.year} &middot; ₹{sheet.total_amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} ({sheet.total_in_words})
              </div>
              <div className={`${calcStyles.row} ${calcStyles.columns} ${calcStyles.mb10}`}>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Payment Reference</label>
                  <input type="text" className={calcStyles.formControl} value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} placeholder="Transaction ID / UTR / Cheque No." />
                </div>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>Remarks</label>
                  <input type="text" className={calcStyles.formControl} value={actionRemarks} onChange={(e) => setActionRemarks(e.target.value)} placeholder="Optional remarks" />
                </div>
              </div>
              <CommonButton
                variant="success"
                loading={actionLoading}
                loadingLabel="Processing…"
                onClick={() => handleSheetAction('accounts-complete', { paymentReference: paymentRef, remarks: actionRemarks })}
              >
                Mark Payment Done
              </CommonButton>
            </div>
          )}

          {/* Payment done summary */}
          {sheetStatus === 'payment_done' && (
            <div className={styles.paymentDoneNote}>
              Payment completed{sheet.accounts_handler_name ? ` by ${sheet.accounts_handler_name}` : ''}{sheet.accounts_completed_at ? ` on ${formatDate(sheet.accounts_completed_at)}` : ''}
              {sheet.payment_reference ? ` — Ref: ${sheet.payment_reference}` : ''}
            </div>
          )}
        </div>
      )}

      {/* Add / Edit form */}
      {showForm && canEdit && (
        <>
          <h2 className={`${calcStyles.h2} ${styles.h2SpacedTop}`}>{editId ? 'Edit Entry' : 'New Reimbursement Entry'}</h2>
          <form ref={formRef} className={calcStyles.sectionPanel} onSubmit={handleSubmit}>
            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Date *</label>
                <input type="date" className={calcStyles.formControl} required min={dateMin} max={dateMax} value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="reimbursement-description-type">Description *</label>
                <Select id="reimbursement-description-type" aria-label="Description" required value={form.descriptionType} onChange={(e) => {
                  const val = e.target.value;
                  setForm((f) => ({
                    ...f, descriptionType: val, description: '', vehicleType: '',
                    ...(val !== f.descriptionType ? { fromLocation: '', toLocation: '', kilometers: '', amount: '' } : {}),
                  }));
                }}>
                  <option value="">— Select type —</option>
                  {DESCRIPTION_OPTIONS.map((d) => <option key={d} value={d}>{d}</option>)}
                </Select>
                {form.descriptionType === 'Other' && (
                  <input type="text" className={`${calcStyles.formControl} ${calcStyles.mt6}`} required value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="Enter description" />
                )}
                {form.descriptionType === 'Conveyance' && (
                  <>
                  <div className={`${calcStyles.inlineFlexGap8} ${calcStyles.mt8}`}>
                    <span className={styles.vehicleTypeLabelText}>Vehicle Type *</span>
                  </div>
                  <div className={`${styles.flexGap12} ${calcStyles.mt4}`}>
                    {Object.keys(VEHICLE_RATE).map((v) => (
                      <label key={v} className={`${styles.vehicleTypeOption} ${form.vehicleType === v ? styles.vehicleTypeOptionActive : styles.vehicleTypeOptionInactive}`}>
                        <input type="radio" name="vehicleType" value={v} checked={form.vehicleType === v} className={styles.hiddenRadio} onChange={() => {
                          setForm((f) => {
                            const km = Number(f.kilometers) || 0;
                            const rate = VEHICLE_RATE[v];
                            const isCab = v === 'Cab';
                            return { ...f, vehicleType: v, amount: isCab ? '' : (km > 0 && rate > 0 ? String(km * rate) : ''), kilometers: isCab ? '' : f.kilometers };
                          });
                        }} />
                        {v}{VEHICLE_RATE[v] > 0 ? ` (₹${VEHICLE_RATE[v]}/km)` : ''}
                      </label>
                    ))}
                  </div>
                  </>
                )}
              </div>
            </div>

            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Who was present</label>
              <div className={calcStyles.small}>
                The full amount is reimbursed to you, the person who paid. Naming colleagues records
                who was there — it does not pay them.
              </div>
              {(form.employeeIds.length > 0 || form.guestNames.length > 0) && (
                <div className={styles.employeePillsWrap}>
                  {form.employeeIds.map((id) => {
                    const user = users.find((u) => u.id === id);
                    const isMe = id === myUserId;
                    return (
                      <CommonChip
                        key={id}
                        size="sm"
                        tone={isMe ? 'brand' : 'default'}
                        label={`${user?.name || user?.username || id}${isMe ? ' (You)' : ''}`}
                        onRemove={isMe ? undefined : () => setForm((f) => ({ ...f, employeeIds: f.employeeIds.filter((c) => c !== id) }))}
                      />
                    );
                  })}
                  {form.guestNames.map((name, idx) => (
                    <CommonChip
                      key={`guest-${idx}`}
                      size="sm"
                      label={`${name} (Guest)`}
                      onRemove={() => setForm((f) => ({ ...f, guestNames: f.guestNames.filter((_, i) => i !== idx) }))}
                    />
                  ))}
                </div>
              )}
              <Select
                value=""
                onChange={(e) => {
                  const id = e.target.value;
                  if (id && !form.employeeIds.includes(id)) setForm((f) => ({ ...f, employeeIds: [...f.employeeIds, id] }));
                }}
              >
                <option value="">— Add someone who was with you (optional) —</option>
                {users.filter((u) => !form.employeeIds.includes(u.id)).map((u) => (
                  <option key={u.id} value={u.id}>{u.name || u.username}</option>
                ))}
              </Select>
              <div className={`${calcStyles.inlineFlexGap8} ${calcStyles.mt6}`}>
                <input
                  type="text"
                  className={calcStyles.formControl}
                  value={guestNameInput}
                  onChange={(e) => setGuestNameInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addGuest(); } }}
                  placeholder="Other — type a guest's name (not an app user)"
                />
                <CommonButton onClick={addGuest}>Add</CommonButton>
              </div>
            </div>

            {TRAVEL_DESCRIPTIONS.has(form.descriptionType) && (
              <div className={`${calcStyles.row} ${calcStyles.columns}`}>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>From{form.descriptionType === 'Conveyance' ? ' *' : ''}</label>
                  <input type="text" className={calcStyles.formControl} required={form.descriptionType === 'Conveyance'} value={form.fromLocation} onChange={(e) => setForm((f) => ({ ...f, fromLocation: e.target.value }))} placeholder="Origin location" />
                </div>
                <div className={calcStyles.field}>
                  <label className={calcStyles.label}>To{form.descriptionType === 'Conveyance' ? ' *' : ''}</label>
                  <input type="text" className={calcStyles.formControl} required={form.descriptionType === 'Conveyance'} value={form.toLocation} onChange={(e) => setForm((f) => ({ ...f, toLocation: e.target.value }))} placeholder="Destination location" />
                </div>
                {form.descriptionType === 'Conveyance' && form.vehicleType !== 'Cab' && (
                  <div className={calcStyles.field}>
                    <label className={calcStyles.label}>Kilometers *</label>
                    <input type="text" inputMode="decimal" className={calcStyles.formControl} required value={form.kilometers} onChange={(e) => {
                      const v = e.target.value;
                      if (v !== '' && !/^\d*\.?\d*$/.test(v)) return;
                      setForm((f) => {
                        const km = Number(v) || 0;
                        const rate = VEHICLE_RATE[f.vehicleType] || 0;
                        const autoAmount = f.vehicleType && km > 0 ? String(km * rate) : f.amount;
                        return { ...f, kilometers: v, amount: autoAmount };
                      });
                    }} placeholder="e.g. 12.5" />
                  </div>
                )}
              </div>
            )}

            <div className={`${calcStyles.row} ${calcStyles.columns}`}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Amount (₹) *{form.descriptionType === 'Conveyance' && form.vehicleType && form.vehicleType !== 'Cab' ? ` — ${form.vehicleType} @ ₹${VEHICLE_RATE[form.vehicleType]}/km` : ''}</label>
                <input type="number" className={`${calcStyles.formControl} ${form.descriptionType === 'Conveyance' && form.vehicleType && form.vehicleType !== 'Cab' ? styles.readonlyInput : ''}`} required value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} min="0.01" step="0.01" placeholder="0.00" readOnly={form.descriptionType === 'Conveyance' && !!form.vehicleType && form.vehicleType !== 'Cab'} />
              </div>
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Mode of Payment</label>
                <Select value={form.modeOfPayment} onChange={(e) => setForm((f) => ({ ...f, modeOfPayment: e.target.value }))}>
                  <option value="">— Select —</option>
                  {MODE_OPTIONS.map((m) => <option key={m} value={m}>{m}</option>)}
                </Select>
              </div>
            </div>

            {amountInWords && (
              <div className={calcStyles.field}>
                <label className={calcStyles.label}>Amount in Words</label>
                <div className={styles.amountInWordsBox}>{amountInWords}</div>
              </div>
            )}

            <div className={calcStyles.field}>
              <label className={calcStyles.label}>Attachment (Bill Proof) {form.descriptionType === 'Conveyance' && (form.vehicleType === '2 Wheeler' || form.vehicleType === '4 Wheeler') ? '' : '*'}</label>
              <label
                className={`${styles.uploadDropzone} ${uploading ? styles.uploadDropzoneBusy : ''}`}
                onMouseEnter={(e) => { if (!uploading) { e.currentTarget.style.borderColor = 'var(--mx-brand)'; e.currentTarget.style.background = 'var(--mx-info-subtle)'; } }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'var(--mx-border-strong)'; e.currentTarget.style.background = 'var(--mx-surface-sunken)'; }}
              >
                <input type="file" multiple accept="image/*,.pdf" onChange={(e) => { handleUpload(e.target.files); e.target.value = ''; }} disabled={uploading} className={styles.hiddenFileInput} />
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--mx-ink-faint)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={styles.uploadIcon}>
                  <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" />
                </svg>
                {uploading
                  ? <span className={styles.uploadStatusText}>Uploading…</span>
                  : <>
                      <span className={styles.uploadTitleText}>Click to upload bill proof</span>
                      <span className={styles.uploadHintText}>Images or PDF up to 10 MB</span>
                    </>
                }
              </label>
              {form.attachmentUrls.length > 0 && (
                <div className={styles.attachmentList}>
                  {form.attachmentUrls.map((url, i) => (
                    <div key={i} className={styles.attachmentRow}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--mx-success)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /><polyline points="14 2 14 8 20 8" />
                      </svg>
                      <a href={url} target="_blank" rel="noopener noreferrer" className={styles.attachmentLink}>
                        {friendlyFileName(url)}
                      </a>
                      <CommonButton variant="destructive" size="sm" onClick={() => setForm((f) => ({ ...f, attachmentUrls: f.attachmentUrls.filter((_, j) => j !== i) }))}>
                        Remove
                      </CommonButton>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className={styles.formSubmitRow}>
              <CommonButton type="submit" variant="primary" disabled={uploading} loading={saving} loadingLabel="Saving…">
                {editId ? 'Update Entry' : 'Add Entry'}
              </CommonButton>
              <CommonButton onClick={cancelForm}>Cancel</CommonButton>
            </div>
          </form>
        </>
      )}

      {showBulkForm && canEdit && (
        <ReimbursementBulkAddForm
          users={users}
          myUserId={myUserId}
          dateMin={dateMin}
          dateMax={dateMax}
          onClose={() => setShowBulkForm(false)}
          onSaved={() => { fetchRecords(); fetchSheet(); }}
        />
      )}

      {/* Monthly sheet */}
      {loading ? (
        <SkeletonTable columns={canEdit ? 11 : 10} rows={6} />
      ) : records.length === 0 ? (
        <div className={historyStyles.empty}>No reimbursement entries for {MONTHS[month - 1]} {year}.</div>
      ) : (
        <>
          <p className={historyStyles.status}>{records.length} entr{records.length === 1 ? 'y' : 'ies'} found for {MONTHS[month - 1]} {year}.</p>
          <div className={historyStyles.tableWrap}>
            <table className={historyStyles.table}>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Date</th>
                  <th>Description</th>
                  <th>Present</th>
                  <th>From</th>
                  <th>To</th>
                  <th>KM</th>
                  <th className={styles.textRight}>Amount</th>
                  <th>Payment</th>
                  <th>Bill Proof</th>
                  {canEdit && <th></th>}
                </tr>
              </thead>
              <tbody>
                {records.map((rec, i) => (
                  <tr key={rec.id}>
                    <td className={styles.rowIndex}>{i + 1}</td>
                    <td className={styles.dateCell}>{formatDate(rec.date)}</td>
                    <td className={styles.descCell}>{rec.description || <span className={styles.dashPlaceholder}>—</span>}</td>
                    <td>
                      {rec.employee_names.length > 0 ? (
                        <div className={styles.tagWrapSm}>
                          {rec.employee_names.map((name, j) => (
                            <span key={j} className={styles.miniTagInfo}>{name}</span>
                          ))}
                        </div>
                      ) : <span className={styles.dashPlaceholder}>—</span>}
                    </td>
                    <td>{rec.from_location || <span className={styles.dashPlaceholder}>—</span>}</td>
                    <td>{rec.to_location || <span className={styles.dashPlaceholder}>—</span>}</td>
                    <td className={historyStyles.num}>{rec.kilometers || <span className={styles.dashPlaceholder}>—</span>}</td>
                    <td className={`${historyStyles.amount} ${styles.amountStrong}`}>₹{rec.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                    <td>{rec.mode_of_payment ? <span className={styles.miniTagNeutral}>{rec.mode_of_payment}</span> : <span className={styles.dashPlaceholder}>—</span>}</td>
                    <td>
                      <div className={styles.tagWrapSm}>
                        {rec.attachment_urls.map((url, j) => (
                          <a key={j} href={url} target="_blank" rel="noopener noreferrer" title={friendlyFileName(url)} className={styles.billLink}>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                            View Bill{rec.attachment_urls.length > 1 ? ` ${j + 1}` : ''}
                          </a>
                        ))}
                      </div>
                    </td>
                    {canEdit && (
                      <td>
                        {(rec.created_by === currentUser.username || isPrivileged) && (
                          <RowActions
                            label="Claim actions"
                            actions={[
                              { key: 'edit', label: 'Edit', icon: <Pencil />, onClick: () => startEdit(rec) },
                              { key: 'delete', label: 'Delete', icon: <Trash2 />, destructive: true, onClick: () => handleDelete(rec.id) }
                            ]}
                          />
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className={styles.tfootRow}>
                  <td colSpan={7} className={styles.tfootLabel}>Monthly Total</td>
                  <td className={`${historyStyles.amount} ${styles.tfootAmount}`}>₹{total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                  <td colSpan={canEdit ? 3 : 2} className={styles.tfootWords}>{totalInWords}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}

      {/* Bills somebody else added that name you. Deliberately read-only and
          amount-free: these used to sit in the table above with their amount
          added into your Monthly Total, which is what made one bill look like
          it was being paid to two people. The note stays so that nobody files
          a second claim for a bill that is already being reimbursed. */}
      {companionNotices.length > 0 && (
        <div className={calcStyles.sectionPanel}>
          <div className={calcStyles.h2}>You were named on these bills</div>
          <div className={calcStyles.small}>
            These record you as present. Whoever paid is being reimbursed in full, so there is nothing
            for you to claim here — please don&apos;t add your own entry for the same bill.
          </div>
          <ul>
            {companionNotices.map((notice) => (
              <li key={notice.id} className={calcStyles.small}>
                {formatDate(notice.date)} — {notice.description || 'No description'} · claimed in full by {notice.claimedByName}
              </li>
            ))}
          </ul>
        </div>
      )}
        </>
      )}

      {/* Pending Approvals Tab */}
      {isReviewer && tab === 'pending' && (
        <>
          {!selectedPending ? (
            <>
              <div className={styles.approvedStats}>
                <StatTile value={pendingSheets.length} label="Pending sheets" tone="brand" />
                <StatTile value={pendingStats.awaitingManager} label="Awaiting manager" tone={pendingStats.awaitingManager ? 'warning' : 'default'} />
                <StatTile value={pendingStats.awaitingHr} label="Awaiting HR" tone={pendingStats.awaitingHr ? 'info' : 'default'} />
                <StatTile value={pendingStats.stale} label={`${STALE_MONTHS_THRESHOLD}+ months pending`} tone={pendingStats.stale ? 'danger' : 'default'} />
              </div>

              <FilterBar>
                <SearchInput value={pendingSearch} onChange={(v) => setPendingSearch(v)} placeholder="Search employee, department, sheet code…" />
                <Dropdown
                  multiselect
                  value={pendingStatusFilter}
                  onChange={setPendingStatusFilter}
                  options={pendingStatusOptions}
                  placeholder="All statuses"
                  label="Status"
                />
                <Dropdown
                  multiselect
                  value={pendingPeriodFilter}
                  onChange={setPendingPeriodFilter}
                  options={pendingPeriodOptions}
                  placeholder="All months"
                  label="Month"
                />
                <RefreshButton onRefresh={fetchPending} label="Refresh pending claims" pushRight />
              </FilterBar>

              {pendingLoading ? (
                <SkeletonTable columns={6} rows={6} />
              ) : (
                <>
                  <Table
                    columns={pendingColumns}
                    rows={pendingPager.rows}
                    rowKey={(s) => s.id}
                    onRowClick={(s) => openPendingSheet(s)}
                    rowClassName={(s) => (monthsBehind(s.year, s.month, now) >= STALE_MONTHS_THRESHOLD ? styles.apRowStale : undefined)}
                    empty={
                      <EmptyState
                        icon={Receipt}
                        title={pendingSheets.length === 0 ? 'No pending approvals' : 'No sheets match'}
                        message={pendingSheets.length === 0 ? 'Nothing is waiting for your approval right now.' : 'Try a different search, status or month.'}
                      />
                    }
                  />
                  <TablePager {...pendingPager.props} noun="sheets" />
                </>
              )}
            </>
          ) : (
            <>
              <div className={styles.sdTopBar}>
                <PageBackButton onBack={() => { setSelectedPending(null); setPendingRecords([]); }} label="Back to list" />
                <CommonButton size="sm" leadingIcon={<Download />} onClick={() => downloadVoucher(selectedPending.id)}>
                  Download Voucher
                </CommonButton>
              </div>

              {/* Sheet info card */}
              {(() => {
                const sp = selectedPending;
                const cfg = STATUS_CONFIG[sp.status] || STATUS_CONFIG.draft;
                return (
                  <div className={styles.sdCard}>
                    <SheetDetailHeader
                      sheet={sp}
                      cfg={cfg}
                      total={pendingTotal}
                      totalWords={pendingTotalInWords}
                      entryCount={pendingRecords.length || sp.entry_count}
                      companyPaid={canSeeAdminEntries ? pendingAdminTotal : null}
                    />

                    {/* Awaiting the employee's resubmission — nothing for a
                        reviewer to decide here (that reopens once they
                        resubmit, back to 'submitted'), but this sheet now
                        shows up in the queue so whoever is waiting on it
                        can see it hasn't been forgotten. */}
                    {(sp.status === 'manager_change_requested' || sp.status === 'hr_change_requested') && (
                      <div className={styles.changeRequestNote}>
                        <strong>Changes requested{sp.change_requested_by ? ` by ${sp.change_requested_by}` : ''}:</strong>{' '}
                        {sp.change_request_remarks || '(no remarks recorded)'}
                        <div className={calcStyles.mt6}>Waiting on {sp.creator_name} to make the fix and resubmit — there is nothing for you to approve until then.</div>
                      </div>
                    )}

                    {/* Manager decision panel */}
                    {sp.status === 'submitted' && (
                      <div className={styles.decisionPanel}>
                        <div className={`${styles.decisionPanelTitle} ${calcStyles.mb10}`}>Your Decision</div>
                        <textarea
                          className={`${calcStyles.formControl} ${styles.decisionTextarea}`}
                          rows={2}
                          placeholder="Remarks (optional for approval, required for changes)"
                          value={actionRemarks}
                          onChange={(e) => setActionRemarks(e.target.value)}
                        />
                        <div className={styles.decisionActionsRow}>
                          <CommonButton variant="success" loading={actionLoading} loadingLabel="Processing…"
                            onClick={() => handlePendingAction('manager-decide', { decision: 'manager_approved', remarks: actionRemarks })}>
                            Approve &amp; Forward to HR
                          </CommonButton>
                          <CommonButton variant="destructive" disabled={actionLoading}
                            onClick={() => {
                              if (!actionRemarks.trim()) { toast.error('Please provide remarks for the change request.'); return; }
                              handlePendingAction('manager-decide', { decision: 'manager_change_requested', remarks: actionRemarks });
                            }}>
                            Request Changes
                          </CommonButton>
                        </div>
                      </div>
                    )}

                    {/* HR decision panel */}
                    {sp.status === 'manager_approved' && (
                      <div className={styles.decisionPanel}>
                        <div className={`${styles.decisionPanelTitle} ${calcStyles.mb6}`}>HR Review</div>
                        {sp.manager_name && (
                          <div className={`${styles.decisionPanelSubMeta} ${calcStyles.mb10}`}>
                            Manager: {sp.manager_name} approved{sp.manager_action_at ? ` on ${formatDate(sp.manager_action_at)}` : ''}
                            {sp.manager_remarks ? ` — "${sp.manager_remarks}"` : ''}
                          </div>
                        )}
                        <textarea
                          className={`${calcStyles.formControl} ${styles.decisionTextarea}`}
                          rows={2}
                          placeholder="Remarks (optional for approval, required for changes)"
                          value={actionRemarks}
                          onChange={(e) => setActionRemarks(e.target.value)}
                        />
                        <div className={styles.decisionActionsRow}>
                          <CommonButton variant="success" loading={actionLoading} loadingLabel="Processing…"
                            onClick={() => handlePendingAction('hr-decide', { decision: 'hr_approved', remarks: actionRemarks })}>
                            Approve &amp; Forward to Accounts
                          </CommonButton>
                          <CommonButton variant="destructive" disabled={actionLoading}
                            onClick={() => {
                              if (!actionRemarks.trim()) { toast.error('Please provide remarks for the change request.'); return; }
                              handlePendingAction('hr-decide', { decision: 'hr_change_requested', remarks: actionRemarks });
                            }}>
                            Request Changes
                          </CommonButton>
                        </div>
                      </div>
                    )}

                    {/* Accounts payment panel */}
                    {sp.status === 'hr_approved' && (
                      <div className={styles.decisionPanel}>
                        <div className={`${styles.decisionPanelTitle} ${calcStyles.mb10}`}>Process Payment</div>
                        <div className={`${calcStyles.row} ${calcStyles.columns} ${calcStyles.mb10}`}>
                          <div className={calcStyles.field}>
                            <label className={calcStyles.label}>Payment Reference</label>
                            <input type="text" className={calcStyles.formControl} value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} placeholder="Transaction ID / UTR / Cheque No." />
                          </div>
                          <div className={calcStyles.field}>
                            <label className={calcStyles.label}>Remarks</label>
                            <input type="text" className={calcStyles.formControl} value={actionRemarks} onChange={(e) => setActionRemarks(e.target.value)} placeholder="Optional remarks" />
                          </div>
                        </div>
                        <CommonButton variant="success" loading={actionLoading} loadingLabel="Processing…"
                          onClick={() => handlePendingAction('accounts-complete', { paymentReference: paymentRef, remarks: actionRemarks })}>
                          Mark Payment Done
                        </CommonButton>
                      </div>
                    )}

                    {/* Super admin only: stop a claim that should never be paid.
                        Sits below Process Payment because it is the exception,
                        not the normal ending, and is styled as a hazard so it
                        reads differently from every other action here. The
                        server re-checks both the role and the status. */}
                    {currentUser.role === 'superadmin' && sp.status === 'hr_approved' && (
                      <div className={styles.dangerPanel}>
                        <div className={styles.dangerPanelTitle}>Delete this claim permanently</div>
                        <div className={styles.dangerPanelBody}>
                          Removes {sp.sheet_code} and {pendingRecords.length > 0 ? `all ${pendingRecords.length} of ` : ''}{sp.creator_name}&apos;s bill
                          entries for {MONTHS[sp.month - 1]} {sp.year} (₹{pendingTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) from the
                          database. It leaves the payment queue and cannot be recovered — {sp.creator_name} would have to enter every bill again.
                          Only the audit log will remember it.
                        </div>
                        <div className={`${calcStyles.row} ${calcStyles.columns} ${calcStyles.mb10}`}>
                          <div className={calcStyles.field}>
                            <label className={calcStyles.label}>Why is this being deleted? *</label>
                            <input
                              type="text"
                              className={calcStyles.formControl}
                              value={deleteReason}
                              onChange={(e) => setDeleteReason(e.target.value)}
                              placeholder="e.g. Duplicate of REIMB-NT0002-202607"
                            />
                          </div>
                          <div className={calcStyles.field}>
                            <label className={calcStyles.label}>Type <strong>{sp.sheet_code}</strong> to confirm *</label>
                            <input
                              type="text"
                              className={calcStyles.formControl}
                              value={deleteConfirm}
                              onChange={(e) => setDeleteConfirm(e.target.value)}
                              placeholder={sp.sheet_code}
                              autoComplete="off"
                            />
                          </div>
                        </div>
                        <CommonButton
                          variant="destructive"
                          leadingIcon={<Trash2 />}
                          disabled={!deleteReason.trim() || deleteConfirm.trim() !== sp.sheet_code}
                          loading={deleting}
                          loadingLabel="Deleting…"
                          onClick={() => handleDeleteSheet(sp.id, sp.sheet_code)}
                        >
                          Delete claim permanently
                        </CommonButton>
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className={styles.sdSectionTitle}>Bill entries <span className={styles.sdSectionCount}>{pendingRecords.length}</span></div>
              {pendingDetailLoading ? (
                <SkeletonTable columns={10} rows={6} />
              ) : pendingRecords.length === 0 ? (
                <div className={historyStyles.empty}>No entries found.</div>
              ) : (
                <div className={historyStyles.tableWrap}>
                  <table className={historyStyles.table}>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Date</th>
                        <th>Description</th>
                        <th>Present</th>
                        <th>From</th>
                        <th>To</th>
                        <th>KM</th>
                        <th className={styles.textRight}>Amount</th>
                        <th>Payment</th>
                        <th>Bill Proof</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pendingRecords.map((rec, i) => (
                        <tr key={rec.id}>
                          <td className={styles.rowIndex}>{i + 1}</td>
                          <td className={styles.dateCell}>{formatDate(rec.date)}</td>
                          <td className={styles.descCell}>{rec.description || <span className={styles.dashPlaceholder}>—</span>}</td>
                          <td>
                            {rec.employee_names.length > 0 ? (
                              <div className={styles.tagWrapSm}>
                                {rec.employee_names.map((name, j) => (
                                  <span key={j} className={styles.miniTagInfo}>{name}</span>
                                ))}
                              </div>
                            ) : <span className={styles.dashPlaceholder}>—</span>}
                          </td>
                          <td>{rec.from_location || <span className={styles.dashPlaceholder}>—</span>}</td>
                          <td>{rec.to_location || <span className={styles.dashPlaceholder}>—</span>}</td>
                          <td className={historyStyles.num}>{rec.kilometers || <span className={styles.dashPlaceholder}>—</span>}</td>
                          <td className={`${historyStyles.amount} ${styles.amountStrong}`}>
                            {editingAmountId === rec.id ? (
                              <div className={styles.inlineFlexGap4}>
                                <input
                                  type="number" step="0.01" min="0.01" autoFocus
                                  value={editingAmountValue}
                                  onChange={(e) => setEditingAmountValue(e.target.value)}
                                  onKeyDown={(e) => { if (e.key === 'Enter') handleHrAmountEdit(rec.id); if (e.key === 'Escape') setEditingAmountId(null); }}
                                  className={styles.amountEditInput}
                                  disabled={editingAmountLoading}
                                />
                                <CommonButton variant="success" size="sm" loading={editingAmountLoading} loadingLabel="..." onClick={() => handleHrAmountEdit(rec.id)}>Save</CommonButton>
                                <CommonButton size="sm" onClick={() => setEditingAmountId(null)} disabled={editingAmountLoading}>Cancel</CommonButton>
                              </div>
                            ) : (
                              <div className={styles.amountDisplayRow}>
                                <span>{'₹'}{rec.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                {isHr && (
                                  <CommonButton
                                    variant="ghost"
                                    size="sm"
                                    iconOnly
                                    leadingIcon={<Pencil />}
                                    title="Edit amount"
                                    aria-label="Edit amount"
                                    onClick={() => { setEditingAmountId(rec.id); setEditingAmountValue(String(rec.amount)); }}
                                  />
                                )}
                              </div>
                            )}
                          </td>
                          <td>{rec.mode_of_payment ? <span className={styles.miniTagNeutralFb}>{rec.mode_of_payment}</span> : <span className={styles.dashPlaceholder}>—</span>}</td>
                          <td>
                            <div className={styles.tagWrapSm}>
                              {rec.attachment_urls.map((url, j) => (
                                <a key={j} href={url} target="_blank" rel="noopener noreferrer" title={friendlyFileName(url)} className={styles.billLink}>
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                                  View Bill{rec.attachment_urls.length > 1 ? ` ${j + 1}` : ''}
                                </a>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className={styles.tfootRow}>
                        <td colSpan={7} className={styles.tfootLabel}>Monthly Total</td>
                        <td className={`${historyStyles.amount} ${styles.tfootAmount}`}>₹{pendingTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                        <td colSpan={2} className={styles.tfootWords}>{pendingTotalInWords}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}

              {/* Admin Entries (Company Paid) — visible to HR/Accounts/Admin/Superadmin only */}
              {canSeeAdminEntries && pendingAdminRecords.length > 0 && (
                <div className={styles.companyPaidWrap}>
                  <div className={styles.companyPaidHeader}>
                    Company Paid Expenses (Added by Admin) — Not included in reimbursement
                  </div>
                  <div className={`${historyStyles.tableWrap} ${styles.companyPaidTableWrap}`}>
                    <table className={historyStyles.table}>
                      <thead>
                        <tr className={styles.blueHeaderRow}>
                          <th>#</th>
                          <th>Date</th>
                          <th>Description</th>
                          <th>From</th>
                          <th>To</th>
                          <th className={styles.textRight}>Total</th>
                          <th className={styles.textCenter}>Split</th>
                          <th className={styles.textRight}>Per Person</th>
                          <th>Payment</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pendingAdminRecords.map((rec, i) => (
                          <tr key={rec.id} className={i % 2 === 0 ? styles.zebraBlue : styles.zebraWhite}>
                            <td className={styles.rowIndex}>{i + 1}</td>
                            <td className={styles.dateCell}>{formatDate(rec.date)}</td>
                            <td>{rec.description || '—'}</td>
                            <td>{rec.from_location || '—'}</td>
                            <td>{rec.to_location || '—'}</td>
                            <td className={styles.smallMutedRight}>
                              {rec.admin_total_amount ? `₹${rec.admin_total_amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '—'}
                            </td>
                            <td className={styles.smallMutedCenter}>
                              {rec.admin_split_count ? `÷ ${rec.admin_split_count}` : '—'}
                            </td>
                            <td className={`${historyStyles.amount} ${styles.amountBlueStrong}`}>
                              ₹{rec.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </td>
                            <td>
                              <span className={styles.miniTagBlue}>
                                {rec.mode_of_payment || 'Company Paid'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className={styles.tfootRowBlue}>
                          <td colSpan={7} className={styles.tfootLabelBlue}>Company Paid Total</td>
                          <td className={`${historyStyles.amount} ${styles.tfootAmountBlue}`}>
                            ₹{pendingAdminTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                          <td className={styles.tfootBorderBlue} />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* Approved Tab */}
      {isReviewer && tab === 'approved' && (
        <>
          {!selectedApproved ? (
            <>
              <div className={styles.approvedStats}>
                <StatTile value={approvedSheets.length} label="Approved sheets" tone="brand" />
                <StatTile value={approvedStats.awaitingPayment} label="Awaiting payment" tone={approvedStats.awaitingPayment ? 'warning' : 'default'} />
                <StatTile value={approvedStats.paid} label="Paid" tone="success" />
                <StatTile value={`₹${approvedStats.total.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`} label="Total amount" tone="info" />
              </div>

              <FilterBar>
                <SearchInput value={approvedSearch} onChange={(v) => setApprovedSearch(v)} placeholder="Search employee, department, sheet code…" />
                <Dropdown
                  multiselect
                  value={approvedStatusFilter}
                  onChange={setApprovedStatusFilter}
                  options={approvedStatusOptions}
                  placeholder="All statuses"
                  label="Status"
                />
                <Dropdown
                  multiselect
                  value={approvedPeriodFilter}
                  onChange={setApprovedPeriodFilter}
                  options={approvedPeriodOptions}
                  placeholder="All months"
                  label="Month"
                />
                <RefreshButton onRefresh={fetchApproved} label="Refresh approved claims" pushRight />
              </FilterBar>

              {approvedLoading ? (
                <SkeletonTable columns={6} rows={6} />
              ) : (
                <>
                  <Table
                    columns={approvedColumns}
                    rows={approvedPager.rows}
                    rowKey={(s) => s.id}
                    onRowClick={(s) => openApprovedSheet(s)}
                    empty={
                      <EmptyState
                        icon={Receipt}
                        title={approvedSheets.length === 0 ? 'No approved sheets yet' : 'No sheets match'}
                        message={approvedSheets.length === 0 ? 'Sheets appear here once a manager or HR approves them.' : 'Try a different search, status or month.'}
                      />
                    }
                  />
                  <TablePager {...approvedPager.props} noun="sheets" />
                </>
              )}
            </>
          ) : (
            <>
              <div className={styles.sdTopBar}>
                <PageBackButton onBack={() => { setSelectedApproved(null); setApprovedRecords([]); }} label="Back to list" />
                <CommonButton size="sm" leadingIcon={<Download />} onClick={() => downloadVoucher(selectedApproved.id)}>
                  Download Voucher
                </CommonButton>
              </div>

              <div className={styles.sdCard}>
                <SheetDetailHeader
                  sheet={selectedApproved}
                  cfg={STATUS_CONFIG[selectedApproved.status] || STATUS_CONFIG.draft}
                  total={approvedTotal}
                  totalWords={approvedTotalInWords}
                  entryCount={approvedRecords.length || selectedApproved.entry_count}
                  companyPaid={canSeeAdminEntries ? approvedAdminTotal : null}
                />
                <ApprovalTrail sheet={selectedApproved} />
              </div>

              <div className={styles.sdSectionTitle}>Bill entries <span className={styles.sdSectionCount}>{approvedRecords.length}</span></div>
              {approvedDetailLoading ? (
                <SkeletonTable columns={10} rows={6} />
              ) : approvedRecords.length === 0 ? (
                <div className={historyStyles.empty}>No entries found.</div>
              ) : (
                <div className={historyStyles.tableWrap}>
                  <table className={historyStyles.table}>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Date</th>
                        <th>Description</th>
                        <th>Present</th>
                        <th>From</th>
                        <th>To</th>
                        <th>KM</th>
                        <th className={styles.textRight}>Amount</th>
                        <th>Payment</th>
                        <th>Bill Proof</th>
                      </tr>
                    </thead>
                    <tbody>
                      {approvedRecords.map((rec, i) => (
                        <tr key={rec.id}>
                          <td className={styles.rowIndex}>{i + 1}</td>
                          <td className={styles.dateCell}>{formatDate(rec.date)}</td>
                          <td className={styles.descCell}>{rec.description || <span className={styles.dashPlaceholder}>—</span>}</td>
                          <td>
                            {rec.employee_names.length > 0 ? (
                              <div className={styles.tagWrapSm}>
                                {rec.employee_names.map((name, j) => (
                                  <span key={j} className={styles.miniTagInfo}>{name}</span>
                                ))}
                              </div>
                            ) : <span className={styles.dashPlaceholder}>—</span>}
                          </td>
                          <td>{rec.from_location || <span className={styles.dashPlaceholder}>—</span>}</td>
                          <td>{rec.to_location || <span className={styles.dashPlaceholder}>—</span>}</td>
                          <td className={historyStyles.num}>{rec.kilometers || <span className={styles.dashPlaceholder}>—</span>}</td>
                          <td className={`${historyStyles.amount} ${styles.amountStrong}`}>₹{rec.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                          <td>{rec.mode_of_payment ? <span className={styles.miniTagNeutral}>{rec.mode_of_payment}</span> : <span className={styles.dashPlaceholder}>—</span>}</td>
                          <td>
                            <div className={styles.tagWrapSm}>
                              {rec.attachment_urls.map((url, j) => (
                                <a key={j} href={url} target="_blank" rel="noopener noreferrer" title={friendlyFileName(url)} className={styles.billLink}>
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                                  View Bill{rec.attachment_urls.length > 1 ? ` ${j + 1}` : ''}
                                </a>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className={styles.tfootRow}>
                        <td colSpan={7} className={styles.tfootLabel}>Monthly Total</td>
                        <td className={`${historyStyles.amount} ${styles.tfootAmount}`}>₹{approvedTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                        <td colSpan={2} className={styles.tfootWords}>{approvedTotalInWords}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}

              {/* Admin Entries (Company Paid) — visible to HR/Accounts/Admin/Superadmin only */}
              {canSeeAdminEntries && approvedAdminRecords.length > 0 && (
                <div className={styles.companyPaidWrap}>
                  <div className={styles.companyPaidHeader}>
                    Company Paid Expenses (Added by Admin) — Not included in reimbursement
                  </div>
                  <div className={`${historyStyles.tableWrap} ${styles.companyPaidTableWrap}`}>
                    <table className={historyStyles.table}>
                      <thead>
                        <tr className={styles.blueHeaderRow}>
                          <th>#</th>
                          <th>Date</th>
                          <th>Description</th>
                          <th>From</th>
                          <th>To</th>
                          <th className={styles.textRight}>Total</th>
                          <th className={styles.textCenter}>Split</th>
                          <th className={styles.textRight}>Per Person</th>
                          <th>Payment</th>
                        </tr>
                      </thead>
                      <tbody>
                        {approvedAdminRecords.map((rec, i) => (
                          <tr key={rec.id} className={i % 2 === 0 ? styles.zebraBlue : styles.zebraWhite}>
                            <td className={styles.rowIndex}>{i + 1}</td>
                            <td className={styles.dateCell}>{formatDate(rec.date)}</td>
                            <td>{rec.description || '—'}</td>
                            <td>{rec.from_location || '—'}</td>
                            <td>{rec.to_location || '—'}</td>
                            <td className={styles.smallMutedRight}>
                              {rec.admin_total_amount ? `₹${rec.admin_total_amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '—'}
                            </td>
                            <td className={styles.smallMutedCenter}>
                              {rec.admin_split_count ? `÷ ${rec.admin_split_count}` : '—'}
                            </td>
                            <td className={`${historyStyles.amount} ${styles.amountBlueStrong}`}>
                              ₹{rec.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </td>
                            <td>
                              <span className={styles.miniTagBlue}>
                                {rec.mode_of_payment || 'Company Paid'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className={styles.tfootRowBlue}>
                          <td colSpan={7} className={styles.tfootLabelBlue}>Company Paid Total</td>
                          <td className={`${historyStyles.amount} ${styles.tfootAmountBlue}`}>
                            ₹{approvedAdminTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                          <td className={styles.tfootBorderBlue} />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}
    </AppShell>
  );
}
