'use client';

import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { CalendarDays, CalendarOff, ClipboardCheck, Download, Eye, FilePlus2, History, Pencil, Table2, Tags } from 'lucide-react';
import { DailyReportPayloadInput, EMPTY_PAYLOAD, TemplateDefinition } from '@/lib/dailyReportTemplates';
import {
  DailyReportEditRequestRecord,
  DailyReportRecord,
  DailyReportRevisionRecord,
  TeamDailyReportRangeResponse,
  TeamDailyReportResponse,
  TeamDailyReportRow
} from '@/lib/dailyReportTypes';
import { Granularity, PeriodBounds, resolveRange, selectableYears } from '@/lib/hrReportPeriod';
import { canOfferMarkLeave } from '@/lib/dailyReportManagerLeave';
import { exportListToPdf } from '@/lib/exportPdf';
import AppShell from './AppShell';
import DailyReportForm from './DailyReportForm';
import DailyReportReadView from './DailyReportReadView';
import Textarea from './ui/Textarea';
import calcStyles from './calculator.module.css';
import historyStyles from './quotationHistory.module.css';
import styles from './dailyReport.module.css';
import Button from './ui/Button';
import CommonButton from './ui/CommonButton';
import Input from './ui/Input';
import Dropdown from './ui/Dropdown';
import { setListParam } from '@/lib/listParam';
import { draftKey, formatDraftTime, readDraft, removeDraft, useDraftAutosave } from '@/lib/formDraft';
import { DAILY_REPORT_DRAFT_DAYS, DailyReportDraft, savedVersion, TEAM_REPORT_DRAFT_FORM } from '@/lib/dailyReportDraft';
import DraftNotice from './DraftNotice';
import SearchInput from './ui/SearchInput';
import FilterBar from './ui/FilterBar';
import StatTile from './ui/StatTile';
import SegmentedToggle from './ui/SegmentedToggle';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import td from './teamDailyReports.module.css';
import Modal, { ModalCancelButton, ModalOkButton } from './ui/Modal';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { SkeletonForm, SkeletonStatCards, SkeletonTable } from './ui/Skeleton';
import { useToast } from './ui/ToastProvider';
import TeamDailyReportsSheet from './TeamDailyReportsSheet';
import DailyReportPdfExport from './DailyReportPdfExport';
import TaskCategoryEditor from './TaskCategoryEditor';
import sheetStyles from './teamSheet.module.css';
import { useAutoRefresh } from '@/lib/useAutoRefresh';
import { lastList, listMark, rememberList } from '@/lib/listMemory';
import { formatIstDateTime } from '@/lib/dailyReportTime';
import RowActions from './ui/RowActions';

type Period = 'day' | 'month' | 'quarter' | 'year' | 'custom';

const PERIOD_OPTIONS: { value: Period; label: string }[] = [
  { value: 'day', label: 'Day' },
  { value: 'month', label: 'Month wise' },
  { value: 'quarter', label: 'Quarter wise' },
  { value: 'year', label: 'Year wise' },
  { value: 'custom', label: 'Custom Range' }
];

// Daily Report has no data before the module shipped — a hardcoded floor is
// safe here (unlike a hardcoded CEILING, the exact mistake
// lib/hrReportPeriod.ts's own header comment documents two real incidents
// from) because the max below is always "now", computed fresh on every call,
// never frozen at today's date.
const DAILY_REPORT_LAUNCH = { year: 2026, month: 10 };
function dailyReportBounds(now: { year: number; month: number }): PeriodBounds {
  return { min: DAILY_REPORT_LAUNCH, max: now };
}

// The manager dashboard.
//
// Rows come from the EXPECTED set, not from the reports that exist, so a
// missing report is a row you can act on rather than an absence you have to
// notice. A draft reads as Missing and is never openable from here: a draft
// is private to its owner and does not satisfy the filing requirement, so
// showing its contents would both leak it and overstate compliance.

const STATUS_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'missing', label: 'Missing' },
  { value: 'late', label: 'Late' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'leave', label: 'On leave' }
];

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : formatIstDateTime(parsed);
}

type DepartmentOption = { id: string; name: string };

// Departments seen in any response, so the multi-select keeps offering every
// department after the range view (whose `departments` follow the filter)
// has been narrowed to one or two of them.
function mergeDepartments(prev: DepartmentOption[], next: DepartmentOption[] | undefined): DepartmentOption[] {
  if (!next?.length) return prev;
  const known = new Set(prev.map((d) => d.id));
  const added = next.filter((d) => !known.has(d.id));
  return added.length ? [...prev, ...added].sort((a, b) => a.name.localeCompare(b.name)) : prev;
}

function istToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function issuesToMap(issues: { path: string; message: string }[] | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  for (const issue of issues ?? []) map[issue.path] = issue.message;
  return map;
}

function initialsOf(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function SubmissionBadge({ row }: { row: TeamDailyReportRow }) {
  if (row.leave_status === 'APPROVED') return <span className={`${styles.badge} ${styles.badgeLeave}`}>On leave</span>;
  if (row.submission_status === 'SUBMITTED_LATE') return <span className={`${styles.badge} ${styles.badgeLate}`}>Submitted late</span>;
  if (row.submission_status === 'SUBMITTED') return <span className={`${styles.badge} ${styles.badgeSubmitted}`}>Submitted</span>;
  if (row.leave_status === 'PENDING') return <span className={`${styles.badge} ${styles.badgeLeave}`}>Leave pending</span>;
  // Today, before the cut-off: nothing is filed but nothing is late either,
  // so it must not wear the Missing badge. See MISSING_VISIBLE_AFTER.
  if (row.submission_status === 'PENDING') {
    return <span className={`${styles.badge} ${styles.badgePending}`}>Not due yet</span>;
  }
  return <span className={`${styles.badge} ${styles.badgeMissing}`}>{row.warning_status === 'ACTIVE' ? 'Missing · warned' : 'Missing'}</span>;
}

type DialogMode = { kind: 'view' | 'edit'; row: TeamDailyReportRow } | { kind: 'file'; row: TeamDailyReportRow } | null;

export default function TeamDailyReportsView({
  initialDate,
  initialReportId,
  embedded,
  viewerId,
  onDateChange
}: {
  initialDate?: string;
  initialReportId?: string;
  embedded?: boolean;
  /** Whose browser copy of a half-filled dialog this is. */
  viewerId: string;
  /** See the identical prop on DailyReportView. */
  onDateChange?: (date: string) => void;
}) {
  const toast = useToast();

  // 'day' is the original dashboard — one date, for chasing a deadline.
  // 'sheet' is the range grid, for the question that dashboard could not
  // answer: what has this person been doing?
  const [mode, setMode] = usePersistentFilter<'day' | 'sheet'>('dailyReports.team.mode', 'day');
  const [categoriesOpen, setCategoriesOpen] = useState(false);

  const [date, setDate] = useState(initialDate ?? istToday());
  // Multi-select filters: an empty list means "all".
  const [departmentId, setDepartmentId] = usePersistentFilter<string[]>('dailyReports.team.department', []);
  const [status, setStatus] = usePersistentFilter<string[]>('dailyReports.team.status', []);
  const [knownDepartments, setKnownDepartments] = useState<DepartmentOption[]>([]);
  const [search, setSearch] = usePersistentFilter('dailyReports.team.search', '');
  const [data, setData] = useState<TeamDailyReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState('');

  // Month/Quarter/Year/Custom Range — a different question from the single
  // date above ("who is missing today" stops meaning anything once more than
  // one day is in view), so it gets its own state, its own fetch and its own
  // table rather than overloading `date`/`data`. 'day' keeps every existing
  // behaviour on this view completely unchanged.
  const [period, setPeriod] = usePersistentFilter<Period>('dailyReports.team.period', 'day');
  const now = useMemo(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  }, []);
  const bounds = useMemo(() => dailyReportBounds(now), [now]);
  const [rangeYear, setRangeYear] = usePersistentFilter('dailyReports.team.rangeYear', now.year);
  const [rangeMonth, setRangeMonth] = usePersistentFilter('dailyReports.team.rangeMonth', now.month);
  const [rangeQuarter, setRangeQuarter] = usePersistentFilter('dailyReports.team.rangeQuarter', Math.ceil(now.month / 3));
  const [customFrom, setCustomFrom] = usePersistentFilter('dailyReports.team.customFrom', istToday());
  const [customTo, setCustomTo] = usePersistentFilter('dailyReports.team.customTo', istToday());
  const [rangeData, setRangeData] = useState<TeamDailyReportRangeResponse | null>(null);

  const activeRange = useMemo(() => {
    if (period === 'day') return null;
    if (period === 'custom') {
      if (!customFrom || !customTo || customFrom > customTo) return null;
      return { from: customFrom, to: customTo, label: `${customFrom} – ${customTo}` };
    }
    const scope = period === 'month' ? rangeMonth : period === 'quarter' ? rangeQuarter : ('all' as const);
    const { from, to } = resolveRange(rangeYear, period as Granularity, scope, now, bounds);
    const label =
      period === 'month'
        ? new Date(rangeYear, rangeMonth - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
        : period === 'quarter'
          ? `Q${rangeQuarter} ${rangeYear}`
          : `${rangeYear}`;
    return { from, to, label };
  }, [period, customFrom, customTo, rangeYear, rangeMonth, rangeQuarter, now, bounds]);

  const [dialog, setDialog] = useState<DialogMode>(null);
  // Mark Leave is its own small dialog rather than another `dialog` kind:
  // that one loads a report and a template to render a form, and this needs
  // neither — only a reason.
  const [leaveFor, setLeaveFor] = useState<TeamDailyReportRow | null>(null);
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveSaving, setLeaveSaving] = useState(false);
  const [dialogReport, setDialogReport] = useState<DailyReportRecord | null>(null);
  const [dialogTemplate, setDialogTemplate] = useState<TemplateDefinition | null>(null);
  const [dialogPayload, setDialogPayload] = useState<DailyReportPayloadInput>(EMPTY_PAYLOAD);
  const [dialogRevisions, setDialogRevisions] = useState<DailyReportRevisionRecord[]>([]);
  const [editRequest, setEditRequest] = useState<DailyReportEditRequestRecord | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [dialogIssues, setDialogIssues] = useState<Record<string, string>>({});
  const [dialogLoading, setDialogLoading] = useState(false);
  const [dialogSaving, setDialogSaving] = useState(false);

  // Filing or editing for somebody: what is typed is kept in this browser, so
  // closing the window or leaving the page by mistake does not lose it.
  const [dialogDirty, setDialogDirty] = useState(false);
  const [dialogNotice, setDialogNotice] = useState<number | null>(null);
  const autosaveKeyFor = useCallback(
    (row: TeamDailyReportRow, kind: string, forDate: string) => draftKey(viewerId, TEAM_REPORT_DRAFT_FORM, `${kind}:${row.employee_id}:${forDate}`),
    [viewerId]
  );
  const dialogDraft = useMemo<DailyReportDraft | null>(
    () => (dialogTemplate ? { template: dialogTemplate.key, base: savedVersion(dialogRevisions), payload: dialogPayload } : null),
    [dialogTemplate, dialogRevisions, dialogPayload]
  );
  const autosave = useDraftAutosave(
    dialog && dialog.kind !== 'view' && !dialogLoading ? autosaveKeyFor(dialog.row, dialog.kind, date) : null,
    dialogDraft,
    dialogDirty,
    DAILY_REPORT_DRAFT_DAYS
  );
  function typeInDialog(next: DailyReportPayloadInput) {
    setDialogPayload(next);
    setDialogDirty(true);
  }
  /** Puts back what was typed before, if it still fits this format and version. */
  const restoreDialog = useCallback((key: string, template: string, base: string) => {
    const draft = readDraft<DailyReportDraft>(key);
    if (!draft) return;
    if (draft.data.template !== template || draft.data.base !== base) {
      removeDraft(key);
      return;
    }
    setDialogPayload(draft.data.payload);
    setDialogDirty(true);
    setDialogNotice(draft.at);
  }, []);
  function discardDialog() {
    autosave.discard();
    setDialogPayload(
      dialogReport
        ? { header: dialogReport.payload ?? {}, entries: dialogReport.entries.map((entry) => ({ ...entry.data })), matrix: dialogReport.matrix ?? {} }
        : EMPTY_PAYLOAD
    );
    setDialogDirty(false);
    setDialogNotice(null);
  }
  const dialogRestored = dialogNotice !== null && dialogDirty && (
    <DraftNotice actions={<CommonButton size="sm" variant="secondary" onClick={discardDialog}>Discard it</CommonButton>}>
      What you typed is back, as you left it at {formatDraftTime(dialogNotice)}. It has not been saved yet.
    </DraftNotice>
  );

  // The most recent change made AFTER this report was submitted, if there was
  // one. listRevisions orders newest first, so the first match is the latest.
  //
  // This matters because an edit is deliberately silent — it mails nobody, so
  // that a typo fix does not become an inbox event — and the dialog otherwise
  // showed the ORIGINAL submission time beside content that might have been
  // rewritten days later, with nothing to suggest it had moved. Surfacing it
  // here is what makes the silence safe rather than merely quiet.
  const lastEditAfterSubmission = dialogRevisions.find((r) => r.action === 'edited') ?? null;

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed('');
    try {
      const params = new URLSearchParams({ date });
      setListParam(params, 'departmentId', departmentId);
      setListParam(params, 'status', status);
      if (search.trim()) params.set('search', search.trim());
      const url = `/api/daily-reports/team?${params.toString()}`;
      const mark = listMark();
      const last = lastList<TeamDailyReportResponse>(url);
      if (last) setData(last);
      const response = await fetch(url);
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
      rememberList(url, body, mark);
      setData(body as TeamDailyReportResponse);
      setKnownDepartments((prev) => mergeDepartments(prev, (body as TeamDailyReportResponse).departments));
    } catch (error) {
      setLoadFailed(error instanceof Error ? error.message : 'Could not load team daily reports.');
    } finally {
      setLoading(false);
    }
  }, [date, departmentId, status, search]);

  const loadRange = useCallback(async () => {
    if (!activeRange) return;
    setLoading(true);
    setLoadFailed('');
    try {
      const params = new URLSearchParams({ from: activeRange.from, to: activeRange.to, label: activeRange.label });
      setListParam(params, 'departmentId', departmentId);
      if (search.trim()) params.set('search', search.trim());
      const url = `/api/daily-reports/team/range?${params.toString()}`;
      const mark = listMark();
      const last = lastList<TeamDailyReportRangeResponse>(url);
      if (last) setRangeData(last);
      const response = await fetch(url);
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
      rememberList(url, body, mark);
      setRangeData(body as TeamDailyReportRangeResponse);
      setKnownDepartments((prev) => mergeDepartments(prev, (body as TeamDailyReportRangeResponse).departments));
    } catch (error) {
      setLoadFailed(error instanceof Error ? error.message : 'Could not load team daily reports.');
    } finally {
      setLoading(false);
    }
  }, [activeRange, departmentId, search]);

  useEffect(() => {
    if (period === 'day') load();
    else loadRange();
  }, [period, load, loadRange]);

  // Suspended while a dialog is open — refetching the table underneath a
  // half-typed report would be disorienting at best. Dialogs only ever open
  // from 'day' mode (a range row has no single report to view/edit), but the
  // guard still matters there.
  useAutoRefresh(period === 'day' ? load : loadRange, { enabled: !dialog && !loading });

  const openReport = useCallback(
    async (row: TeamDailyReportRow, kind: 'view' | 'edit') => {
      if (!row.report_id) return;
      setDialog({ kind, row });
      setDialogLoading(true);
      setDialogIssues({});
      setDialogRevisions([]);
      setDialogDirty(false);
      setDialogNotice(null);
      setEditRequest(null);
      setDecisionReason('');
      try {
        const response = await fetch(`/api/daily-reports/${row.report_id}`);
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || `Could not open this report (${response.status})`);
        setDialogReport(body.report as DailyReportRecord);
        setDialogTemplate(body.template as TemplateDefinition);
        setDialogPayload({
          header: body.report.payload ?? {},
          entries: (body.report.entries ?? []).map((entry: { data: Record<string, unknown> }) => ({ ...entry.data })),
          matrix: body.report.matrix ?? {}
        });
        if (kind === 'edit') restoreDialog(autosaveKeyFor(row, kind, date), body.template.key, savedVersion(body.revisions));
        setDialogRevisions((body.revisions ?? []) as DailyReportRevisionRecord[]);
        // Whether this filed report is currently unlocked, and by whom. A
        // separate call so the report endpoint keeps its single job.
        const live = await fetch(`/api/daily-reports/${row.report_id}/edit-request`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
        setEditRequest((live?.edit_request ?? null) as DailyReportEditRequestRecord | null);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Could not open this report.');
        setDialog(null);
      } finally {
        setDialogLoading(false);
      }
    },
    [toast, restoreDialog, autosaveKeyFor, date]
  );

  // Deep link from a notification: open the report the bell pointed at.
  //
  // Latched, and that latch is load-bearing rather than tidiness. `data` is
  // state and gets a new identity every time the list reloads, and opening
  // the dialog is itself what changes `dialog` — which flips useAutoRefresh's
  // `enabled` above and provokes another load. So the effect re-fired on its
  // own output: open -> reload -> new data -> open -> ... until React gave up
  // with "Maximum update depth exceeded", and the dialog never appeared at
  // all. Every notification link to a daily report landed on a spinning page.
  // Opening it once per deep link is the whole of the fix.
  // A ref, not state: the latch exists to stop the effect re-entering, and
  // nothing renders from it — setting state here would be the very cascading
  // render this is trying to prevent (and react-hooks/set-state-in-effect
  // says so).
  const deepLinkHandled = useRef(false);
  useEffect(() => {
    if (deepLinkHandled.current || !initialReportId || !data) return;
    const row = data.rows.find((r) => r.report_id === initialReportId);
    if (!row) return;
    deepLinkHandled.current = true;
    openReport(row, 'view');
  }, [initialReportId, data, openReport]);

  async function decideEdit(decision: 'APPROVED' | 'REJECTED') {
    if (!editRequest) return;
    if (!decisionReason.trim()) {
      toast.error(decision === 'APPROVED' ? 'Say what you are allowing to be changed.' : 'Say why — the employee sees this.');
      return;
    }
    setDialogSaving(true);
    try {
      const response = await fetch(`/api/daily-reports/edit-requests/${editRequest.id}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, reason: decisionReason.trim() })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || 'Could not record that decision.');
      setEditRequest((body.edit_request ?? null) as DailyReportEditRequestRecord | null);
      setDecisionReason('');
      toast.success(decision === 'APPROVED' ? 'Allowed — they can make one change.' : 'Refused. They have been told.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not record that decision.');
    } finally {
      setDialogSaving(false);
    }
  }

  async function openFileForThem(row: TeamDailyReportRow) {
    setDialog({ kind: 'file', row });
    setDialogLoading(true);
    setDialogIssues({});
    setDialogReport(null);
    setDialogRevisions([]);
    setDialogPayload(EMPTY_PAYLOAD);
    setDialogDirty(false);
    setDialogNotice(null);
    try {
      // The department's own resolved template — the same schema, with the
      // same admin overrides, that the employee would have been given. A
      // manager-filed report is therefore structurally identical to a
      // self-filed one rather than a manager's approximation of it.
      const response = await fetch(`/api/daily-reports/team/template?departmentId=${encodeURIComponent(row.department_id)}`);
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || 'Could not load the report format.');
      setDialogTemplate(body.template as TemplateDefinition);
      restoreDialog(autosaveKeyFor(row, 'file', date), body.template.key, '');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not load the report format.');
      setDialog(null);
    } finally {
      setDialogLoading(false);
    }
  }

  async function saveEdit() {
    if (!dialog || dialog.kind !== 'edit' || !dialogReport) return;
    setDialogSaving(true);
    setDialogIssues({});
    try {
      const response = await fetch(`/api/daily-reports/${dialogReport.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dialogPayload)
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        if (body?.issues) setDialogIssues(issuesToMap(body.issues));
        throw new Error(body?.error || `Could not save (${response.status})`);
      }
      autosave.discard();
      setDialog(null);
      await load();
      toast.success('Report updated. The original submission time is unchanged.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save this report.');
    } finally {
      setDialogSaving(false);
    }
  }

  async function fileForThem() {
    if (!dialog || dialog.kind !== 'file') return;
    setDialogSaving(true);
    setDialogIssues({});
    try {
      const response = await fetch('/api/daily-reports/team/file-for-employee', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: dialog.row.employee_id, reportDate: date, mode: 'submit', ...dialogPayload })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        if (body?.issues) setDialogIssues(issuesToMap(body.issues));
        throw new Error(body?.error || `Could not file this report (${response.status})`);
      }
      autosave.discard();
      setDialog(null);
      await load();
      toast.success(`Report filed for ${dialog.row.employee_name}. They have been notified, and it is marked as manager-filed.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not file this report.');
    } finally {
      setDialogSaving(false);
    }
  }

  // The manager's own decision — no HR step. The date stops being expected
  // of them and any warning already raised for it is waived.
  async function markLeave() {
    if (!leaveFor) return;
    setLeaveSaving(true);
    try {
      const response = await fetch('/api/daily-reports/team/mark-leave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: leaveFor.employee_id, reportDate: date, reason: leaveReason })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || `Could not mark leave (${response.status})`);
      const name = leaveFor.employee_name;
      setLeaveFor(null);
      setLeaveReason('');
      await load();
      toast.success(
        body?.waived_warning
          ? `${name} is marked on leave for ${date}. The warning already recorded for that date has been waived, and they have been notified.`
          : `${name} is marked on leave for ${date} — no report is expected and no warning will be raised. They have been notified.`
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not mark leave.');
    } finally {
      setLeaveSaving(false);
    }
  }

  function exportRangePdf() {
    if (!rangeData) return;
    const departmentLabel = departmentId.length
      ? departmentId.map((id) => knownDepartments.find((d) => d.id === id)?.name || 'Department').join(', ')
      : 'All Departments';
    exportListToPdf(
      `Daily Report — ${departmentLabel} — ${rangeData.label}`,
      ['Employee', 'Department', 'Report days', 'Filed', 'On time', 'Late', 'Missing', 'On leave', 'Before joining', 'Warnings', 'On-time %'],
      rangeData.rows.map((r) => {
        const owedDays = Math.max(0, r.expected - r.leave_covered);
        const onTime = r.submitted - r.submitted_late;
        const warnings = r.warnings_missed + r.warnings_zero_activity;
        return [
          r.employee_name, r.department_name, r.report_days,
          `${r.submitted}${r.filed_on_off_day ? ` (+${r.filed_on_off_day})` : ''}`, onTime, r.submitted_late || '', r.missing || '',
          r.leave_covered ? `${r.leave_covered}${r.leave_pending ? '*' : ''}` : '', r.before_joining || '',
          warnings ? `${warnings}${r.warnings_zero_activity ? ` (${r.warnings_zero_activity} Z)` : ''}` : '',
          owedDays ? `${Math.round((onTime / owedDays) * 100)}%` : '—'
        ];
      }),
      `daily-report-${departmentLabel.toLowerCase().replace(/\s+/g, '-')}-${rangeData.from}-to-${rangeData.to}.pdf`
    );
  }

  const title = 'Team Daily Reports';
  const subtitle = 'Reports › who filed, who filed late, and who is missing.';

  // See the identical note in DailyReportView: as a tab inside the merged
  // page the parent owns the AppShell, so this must not render its own.
  const wrap = (node: ReactNode) =>
    embedded ? <>{node}</> : <AppShell title={title} subtitle={subtitle}>{node}</AppShell>;

  const pickStatus = (v: string) => setStatus((cur) => (cur.length === 1 && cur[0] === v ? [] : [v]));
  const isOnly = (v: string) => status.length === 1 && status[0] === v;
  const dayPager = usePagination(data?.rows ?? [], 25);
  const rangePager = usePagination(rangeData?.rows ?? [], 25);

  const dayRowTone = (row: TeamDailyReportRow) =>
    row.leave_status ? undefined : row.submission_status === 'MISSING' ? td.rowMissing : row.is_late ? td.rowLate : undefined;

  const dayColumns: TableColumn<TeamDailyReportRow>[] = [
    {
      key: 'employee',
      header: 'Employee',
      headerClassName: td.cEmployee,
      render: (row) => (
        <div className={td.person}>
          <span className={td.avatar} aria-hidden="true">{initialsOf(row.employee_name)}</span>
          <span className={td.twoLine}>
            <span className={td.name} title={row.employee_name}>{row.employee_name}</span>
            <span className={td.sub}>
              {row.department_name}
              {row.filed_by_name && <span className={`${styles.badge} ${styles.badgeManagerFiled}`}>Filed by {row.filed_by_name}</span>}
            </span>
          </span>
        </div>
      )
    },
    { key: 'submission', header: 'Submission', headerClassName: td.cStatus, render: (row) => <SubmissionBadge row={row} /> },
    { key: 'submittedAt', header: 'Submitted at', headerClassName: td.cDate, render: (row) => (row.submitted_at ? <span className={td.small}>{formatDateTime(row.submitted_at)}</span> : <span className={td.muted}>—</span>) },
    { key: 'leave', header: 'Leave', headerClassName: td.cLeave, render: (row) => (row.leave_status ? <span className={`${styles.badge} ${styles.badgeLeave}`}>{row.leave_status.toLowerCase()}</span> : <span className={td.muted}>—</span>) },
    // How much is actually in a report — useful when scanning twenty people.
    { key: 'entries', header: 'Entries', headerClassName: td.cNum, render: (row) => (row.report_id ? <strong className={td.num}>{row.entry_count}</strong> : <span className={td.muted}>—</span>) },
    {
      key: 'action',
      header: '',
      headerClassName: td.cAction,
      render: (row) => {
        if (!data) return null;
        // "They weren't here" (Mark Leave) is the other honest answer to a
        // missing report; hidden once a live claim covers the date.
        const showMarkLeave = canOfferMarkLeave(row, data.can_file_for_others);
        const hasAny = Boolean(row.report_id) || data.can_file_for_others || showMarkLeave;
        if (!hasAny) return <span className={td.muted}>—</span>;
        return (
          <RowActions
            label={`Report actions for ${row.employee_name}`}
            // Two actions (View + Edit, or File for Them + Mark Leave) show as
            // buttons side by side; only a third collapses them into ⋮.
            maxInline={2}
            actions={[
              { key: 'view', label: 'View', icon: <Eye size={14} />, hidden: !row.report_id, onClick: () => openReport(row, 'view') },
              { key: 'edit', label: 'Edit', icon: <Pencil size={14} />, hidden: !row.report_id, onClick: () => openReport(row, 'edit') },
              { key: 'file', label: 'File for Them', icon: <FilePlus2 size={14} />, variant: 'primary', hidden: Boolean(row.report_id) || !data.can_file_for_others, onClick: () => openFileForThem(row) },
              { key: 'leave', label: 'Mark Leave', icon: <CalendarOff size={14} />, hidden: !showMarkLeave, onClick: () => { setLeaveFor(row); setLeaveReason(''); } }
            ]}
          />
        );
      }
    }
  ];

  type RangeRow = TeamDailyReportRangeResponse['rows'][number];
  const rangeColumns: TableColumn<RangeRow>[] = [
    {
      key: 'employee',
      header: 'Employee',
      headerClassName: td.cEmployee,
      render: (row) => (
        <div className={td.person}>
          <span className={td.avatar} aria-hidden="true">{initialsOf(row.employee_name)}</span>
          <span className={td.twoLine}>
            <span className={td.name} title={row.employee_name}>{row.employee_name}</span>
            <span className={td.sub}>{row.department_name}</span>
          </span>
        </div>
      )
    },
    { key: 'days', header: 'Report days', headerClassName: td.cNum, render: (row) => <span className={td.num}>{row.report_days}</span> },
    {
      key: 'filed',
      header: 'Filed',
      headerClassName: td.cNum,
      render: (row) => (
        <span className={td.num} title={row.filed_on_off_day ? `${row.filed_on_off_day} more filed on a holiday/off day or leave day (not counted)` : undefined}>
          {row.submitted}{row.filed_on_off_day ? <span className={td.muted}> (+{row.filed_on_off_day})</span> : ''}
        </span>
      )
    },
    { key: 'onTime', header: 'On time', headerClassName: td.cNum, render: (row) => <span className={`${td.num} ${td.ok}`}>{row.submitted - row.submitted_late}</span> },
    { key: 'late', header: 'Late', headerClassName: td.cNum, render: (row) => (row.submitted_late ? <span className={`${td.num} ${td.warn}`}>{row.submitted_late}</span> : <span className={td.muted}>—</span>) },
    { key: 'missing', header: 'Missing', headerClassName: td.cNum, render: (row) => (row.missing ? <span className={`${td.num} ${td.bad}`}>{row.missing}</span> : <span className={td.muted}>—</span>) },
    { key: 'leave', header: 'On leave', headerClassName: td.cNum, render: (row) => (row.leave_covered ? <span className={td.num} title={row.leave_pending ? 'Some leave still awaiting HR approval' : undefined}>{row.leave_covered}{row.leave_pending ? '*' : ''}</span> : <span className={td.muted}>—</span>) },
    { key: 'before', header: 'Before joining', headerClassName: td.cNumWide, render: (row) => (row.before_joining ? <span className={td.num}>{row.before_joining}</span> : <span className={td.muted}>—</span>) },
    {
      key: 'warnings',
      header: 'Warnings',
      headerClassName: td.cNumWide,
      render: (row) => {
        const w = row.warnings_missed + row.warnings_zero_activity;
        return w ? <span className={td.warnPill} title="Active (not waived) warnings. Z = filed with zero activity">{w}{row.warnings_zero_activity ? ` (${row.warnings_zero_activity} Z)` : ''}</span> : <span className={td.muted}>—</span>;
      }
    },
    {
      key: 'pct',
      header: 'On-time %',
      headerClassName: td.cPct,
      render: (row) => {
        const owed = Math.max(0, row.expected - row.leave_covered);
        if (!owed) return <span className={td.muted}>—</span>;
        const pct = Math.round(((row.submitted - row.submitted_late) / owed) * 100);
        return (
          <span className={td.pct}>
            <span className={td.pctTrack}><span className={`${td.pctFill} ${pct >= 90 ? td.pctGood : pct >= 60 ? td.pctMid : td.pctLow}`} style={{ width: `${Math.min(100, pct)}%` }} /></span>
            <strong className={td.num}>{pct}%</strong>
          </span>
        );
      }
    }
  ];

  if (loadFailed) {
    return wrap(<ErrorState message={loadFailed} onRetry={load} />);
  }

  const modeSwitch = (
    <div className={td.topRow}>
      <SegmentedToggle<'day' | 'sheet'>
        value={mode}
        onChange={setMode}
        options={[
          { value: 'day', label: <span className={td.iconLabel}><CalendarDays size={15} aria-hidden="true" /> Day view</span> },
          { value: 'sheet', label: <span className={td.iconLabel}><Table2 size={15} aria-hidden="true" /> Sheet view</span> }
        ]}
      />
      <span className={td.grow} />
      {/* Shapes what the reports in both views can say. Opens read-only for
          a department the viewer can see but does not manage. */}
      <CommonButton variant="secondary" leadingIcon={<Tags />} onClick={() => setCategoriesOpen(true)}>
        Task categories
      </CommonButton>
      {mode === 'day' && period !== 'day' && rangeData && rangeData.rows.length > 0 && (
        <CommonButton variant="secondary" leadingIcon={<Download />} onClick={exportRangePdf}>Summary PDF</CommonButton>
      )}
      {mode === 'day' && (
        <DailyReportPdfExport
          mode="team"
          departments={(period === 'day' ? data?.departments : rangeData?.departments) ?? []}
          employees={Array.from(
            new Map(((period === 'day' ? data?.rows : rangeData?.rows) ?? []).map((r) => [r.employee_id, { id: r.employee_id, name: r.employee_name }])).values()
          )}
          label="Full Reports PDF"
        />
      )}
    </div>
  );

  const categoryDialog = categoriesOpen ? <TaskCategoryEditor onClose={() => setCategoriesOpen(false)} /> : null;

  if (mode === 'sheet') {
    return wrap(
      <>
        {modeSwitch}
        {categoryDialog}
        {/* Opening a square jumps the day view to that person's date — the
            two views share one dialog rather than duplicating the reader. */}
        <TeamDailyReportsSheet
          onOpenDay={(_employeeId, day) => {
            setDate(day);
            onDateChange?.(day);
            setMode('day');
          }}
        />
      </>
    );
  }

  return wrap(
    <>
      {modeSwitch}
      {categoryDialog}
      <FilterBar>
        <Dropdown
          label="Period"
          value={period}
          onChange={(v) => v && setPeriod(v)}
          options={PERIOD_OPTIONS}
          clearable={false}
          ariaLabel="Period"
        />

        {period === 'day' && (
          <Input
            type="date"
            auto
            value={date}
            max={istToday()}
            onChange={(e) => {
              setDate(e.target.value);
              onDateChange?.(e.target.value);
            }}
            aria-label="Reporting date"
          />
        )}
        {period === 'month' && (
          <>
            <Dropdown
              value={String(rangeMonth)}
              onChange={(v) => v && setRangeMonth(Number(v))}
              options={Array.from({ length: 12 }, (_, i) => i + 1).map((m) => ({
                value: String(m),
                label: new Date(2026, m - 1, 1).toLocaleDateString('en-IN', { month: 'long' })
              }))}
              clearable={false}
              ariaLabel="Month"
            />
            <Dropdown
              value={String(rangeYear)}
              onChange={(v) => v && setRangeYear(Number(v))}
              options={selectableYears(now, bounds).map((y) => ({ value: String(y), label: String(y) }))}
              clearable={false}
              ariaLabel="Year"
            />
          </>
        )}
        {period === 'quarter' && (
          <>
            <Dropdown
              value={String(rangeQuarter)}
              onChange={(v) => v && setRangeQuarter(Number(v))}
              options={[1, 2, 3, 4].map((q) => ({ value: String(q), label: `Q${q}` }))}
              clearable={false}
              ariaLabel="Quarter"
            />
            <Dropdown
              value={String(rangeYear)}
              onChange={(v) => v && setRangeYear(Number(v))}
              options={selectableYears(now, bounds).map((y) => ({ value: String(y), label: String(y) }))}
              clearable={false}
              ariaLabel="Year"
            />
          </>
        )}
        {period === 'year' && (
          <Dropdown
            value={String(rangeYear)}
            onChange={(v) => v && setRangeYear(Number(v))}
            options={selectableYears(now, bounds).map((y) => ({ value: String(y), label: String(y) }))}
            clearable={false}
            ariaLabel="Year"
          />
        )}
        {period === 'custom' && (
          <>
            <Input type="date" auto value={customFrom} max={customTo || istToday()} onChange={(e) => setCustomFrom(e.target.value)} aria-label="From date" />
            <Input type="date" auto value={customTo} min={customFrom} max={istToday()} onChange={(e) => setCustomTo(e.target.value)} aria-label="To date" />
          </>
        )}

        {(period === 'day' ? data : rangeData) && knownDepartments.length > 1 && (
          <Dropdown
            multiselect
            value={departmentId}
            onChange={setDepartmentId}
            placeholder="All departments"
            label="Department"
            options={knownDepartments.map((department) => ({ value: department.id, label: department.name }))}
            ariaLabel="Department"
          />
        )}
        {period === 'day' && (
          <Dropdown
            multiselect
            value={status}
            onChange={setStatus}
            placeholder="All statuses"
            label="Status"
            options={STATUS_FILTERS.filter((filter) => filter.value !== 'all')}
            ariaLabel="Submission status"
          />
        )}
        <SearchInput value={search} placeholder="Search employee or department…" onChange={(v) => setSearch(v)} aria-label="Search" />
      </FilterBar>

      {period === 'day' ? (
        <>
          {data && (
            <>
              {!data.is_working_day && (
                <div className={`${styles.banner} ${styles.bannerNotice}`}>
                  <span className={styles.bannerIcon}><ClipboardCheck size={17} /></span>
                  <div className={styles.bannerBody}>
                    <div className={styles.bannerHeadline}>Not a working day</div>
                    <div className={styles.bannerDetail}>No reports are expected for this date, so nobody here is counted as missing.</div>
                  </div>
                </div>
              )}
              <div className={td.statRow}>
                <StatTile value={data.kpis.expected} label="Expected" onClick={() => setStatus([])} active={status.length === 0} />
                <StatTile value={data.kpis.submitted} label="Submitted" tone="success" onClick={() => pickStatus('submitted')} active={isOnly('submitted')} />
                <StatTile value={data.kpis.submitted_late} label="Submitted late" tone="warning" onClick={() => pickStatus('late')} active={isOnly('late')} />
                <StatTile value={data.kpis.missing} label="Missing" tone="danger" onClick={() => pickStatus('missing')} active={isOnly('missing')} />
                <StatTile value={data.kpis.pending_leave} label="Pending leave" tone="info" onClick={() => pickStatus('leave')} active={isOnly('leave')} />
                <StatTile value={data.kpis.approved_leave} label="Approved leave" tone="accent" onClick={() => pickStatus('leave')} />
                {data.kpis.not_configured > 0 && <StatTile value={data.kpis.not_configured} label="Not expected" />}
              </div>
              <p className={styles.sectionHint}>
                Deadline for {date}: {formatDateTime(data.deadline_at)}. Drafts are private to their owner and count as missing until submitted.
              </p>
            </>
          )}

          {loading && !data ? (
            <>
              <div style={{ marginBottom: 'var(--mx-space-4)' }}><SkeletonStatCards count={6} minWidth={132} withIcon={false} /></div>
              <SkeletonTable columns={8} rows={6} />
            </>
          ) : !data || data.rows.length === 0 ? (
            <EmptyState
              icon={ClipboardCheck}
              title="Nothing to show for this date"
              message={
                data && data.kpis.expected === 0
                  ? 'No employee in your scope is expected to file on this date — either it is not a working day, or their department has no approved report format yet.'
                  : 'No rows match these filters. Try clearing the search or the status filter.'
              }
            />
          ) : (
            <>
              <Table
                columns={dayColumns}
                rows={dayPager.rows}
                rowKey={(row) => row.employee_id}
                rowClassName={(row) => dayRowTone(row)}
                tableClassName={td.fitTable}
                empty={null}
              />
              <TablePager {...dayPager.props} noun="people" />
            </>
          )}
        </>
      ) : (
        <>
          {rangeData && (
            <>
              <div className={td.statRow}>
                <StatTile value={rangeData.totals.report_days} label="Report days (each)" />
                <StatTile value={rangeData.totals.submitted} label="Filed" tone="success" />
                <StatTile value={rangeData.totals.submitted_late} label="Late" tone="warning" />
                <StatTile value={rangeData.totals.missing} label="Missing" tone="danger" />
                <StatTile value={rangeData.totals.leave_covered} label="On leave" tone="info" />
                <StatTile value={rangeData.totals.before_joining} label="Before joining" />
              </div>
              <p className={styles.sectionHint}>{rangeData.label} ({rangeData.from} to {rangeData.to}) — working days only.</p>
            </>
          )}

          {loading && !rangeData ? (
            <>
              <div style={{ marginBottom: 'var(--mx-space-4)' }}><SkeletonStatCards count={6} minWidth={132} withIcon={false} /></div>
              <SkeletonTable columns={11} rows={6} />
            </>
          ) : !activeRange ? (
            <EmptyState icon={ClipboardCheck} title="Pick a valid range" message="The 'from' date must not be after the 'to' date." />
          ) : !rangeData || rangeData.rows.length === 0 ? (
            <EmptyState
              icon={ClipboardCheck}
              title="Nothing to show for this period"
              message="No employee in your scope was expected to file in this range, or no rows match the search."
            />
          ) : (
            <>
              <Table
                columns={rangeColumns}
                rows={rangePager.rows}
                rowKey={(row) => row.employee_id}
                tableClassName={td.fitTable}
                empty={null}
              />
              <TablePager {...rangePager.props} noun="people" />
              <p className={td.footnote}>
                Filed + Missing + On leave + Before joining = Report days. 48 (+3) = 48 reports on working days + 3 extra filed on a holiday/Sunday (shown, not counted in On-time %). * = leave awaiting HR approval.
                A late report keeps its warning, so Warnings can be more than Missing.
              </p>
            </>
          )}
        </>
      )}

      {leaveFor && (
        <Modal
          title={`Mark ${leaveFor.employee_name} on leave — ${date}`}
          ariaLabel="Mark a team member on leave for a reporting date"
          onClose={() => setLeaveFor(null)}
          dismissible={!leaveSaving}
          footer={
            <>
              <ModalCancelButton onClick={() => setLeaveFor(null)} disabled={leaveSaving}>Cancel</ModalCancelButton>
              <ModalOkButton onClick={markLeave} disabled={leaveSaving || !leaveReason.trim()}>
                {leaveSaving ? 'Marking…' : 'Mark Leave'}
              </ModalOkButton>
            </>
          }
        >
          <div className={`${styles.banner} ${styles.bannerNotice}`}>
            <span className={styles.bannerIcon}><CalendarOff size={17} /></span>
            <div className={styles.bannerBody}>
              <div className={styles.bannerHeadline}>No report will be expected for {date}</div>
              <div className={styles.bannerDetail}>
                This is your decision as their manager — it does not wait for HR. {leaveFor.employee_name} will be told that you marked it and
                why, HR sees it in the leave log, and if a missed-report warning was already recorded for {date} it is waived.
              </div>
            </div>
          </div>
          <div className={calcStyles.field}>
            <label className={calcStyles.label} htmlFor="mark-leave-reason">
              Reason <span className={calcStyles.small}>(required — {leaveFor.employee_name} and HR both see it)</span>
            </label>
            <Textarea
              id="mark-leave-reason"
              value={leaveReason}
              onChange={(e) => setLeaveReason(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="e.g. On approved casual leave / travelling for the Ahmedabad install"
              disabled={leaveSaving}
            />
          </div>
        </Modal>
      )}

      {dialog && (
        <Modal
          size="full"
          title={
            dialog.kind === 'file'
              ? `File a report for ${dialog.row.employee_name} — ${date}`
              : `${dialog.row.employee_name} · ${date}${dialog.kind === 'edit' ? ' (editing)' : ''}`
          }
          ariaLabel={dialog.kind === 'file' ? 'File a daily report on behalf of an employee' : 'Daily report'}
          onClose={() => setDialog(null)}
          dismissible={!dialogSaving}
          footer={
            <>
              <ModalCancelButton onClick={() => setDialog(null)} disabled={dialogSaving}>Close</ModalCancelButton>
              {dialog.kind === 'edit' && (
                <ModalOkButton onClick={saveEdit} disabled={dialogSaving}>{dialogSaving ? 'Saving…' : 'Save Changes'}</ModalOkButton>
              )}
              {dialog.kind === 'file' && (
                <ModalOkButton onClick={fileForThem} disabled={dialogSaving}>{dialogSaving ? 'Filing…' : 'File & Submit'}</ModalOkButton>
              )}
            </>
          }
        >
          {dialogLoading ? (
            <SkeletonForm fields={4} />
          ) : dialog.kind === 'file' ? (
            <>
              <div className={`${styles.banner} ${styles.bannerNotice}`}>
                <span className={styles.bannerIcon}><FilePlus2 size={17} /></span>
                <div className={styles.bannerBody}>
                  <div className={styles.bannerHeadline}>Filing on {dialog.row.employee_name}&apos;s behalf</div>
                  <div className={styles.bannerDetail}>
                    They stay the owner of this report and will be notified that you filed it. It is recorded as manager-filed, and the usual deadline
                    applies — if the deadline for {date} has passed it will be marked as submitted late.
                  </div>
                </div>
              </div>
              {dialogRestored}
              {dialogTemplate && (
                <DailyReportForm
                  template={dialogTemplate}
                  value={dialogPayload}
                  onChange={typeInDialog}
                  issues={dialogIssues}
                  reportDate={date}
                  employeeId={dialog.row.employee_id}
                />
              )}
            </>
          ) : (
            dialogTemplate &&
            dialogReport && (
              <>
                <div className={styles.metaRow}>
                  <div className={styles.metaItem}>
                    <span className={styles.metaLabel}>Submission</span>
                    <span className={styles.metaValue}>
                      <span className={`${styles.badge} ${dialogReport.is_late ? styles.badgeLate : styles.badgeSubmitted}`}>
                        {dialogReport.is_late ? 'Submitted late' : 'Submitted'}
                      </span>
                    </span>
                  </div>
                  <div className={styles.metaItem}>
                    <span className={styles.metaLabel}>Submitted at</span>
                    <span className={styles.metaValue}>{formatDateTime(dialogReport.submitted_at)}</span>
                  </div>
                  {lastEditAfterSubmission && (
                    <div className={styles.metaItem}>
                      <span className={styles.metaLabel}>Changed since</span>
                      <span className={styles.metaValue}>
                        {formatDateTime(lastEditAfterSubmission.at)}
                        {lastEditAfterSubmission.actor_name ? ` by ${lastEditAfterSubmission.actor_name}` : ''}
                      </span>
                    </div>
                  )}
                  <div className={styles.metaItem}>
                    <span className={styles.metaLabel}>Deadline was</span>
                    <span className={styles.metaValue}>{formatDateTime(dialogReport.deadline_at)}</span>
                  </div>
                  {dialogReport.filed_by_name && (
                    <div className={styles.metaItem}>
                      <span className={styles.metaLabel}>Filed by</span>
                      <span className={styles.metaValue}>{dialogReport.filed_by_name}</span>
                    </div>
                  )}
                </div>

                {dialog.kind === 'view' && editRequest && (
                  <div className={styles.sectionBlock}>
                    <div className={styles.sectionHead}>
                      <h3 className={styles.sectionTitle}>
                        {editRequest.status === 'PENDING' ? 'Asking to edit this report' : 'Permission to edit'}
                      </h3>
                    </div>
                    <p className={styles.sectionHint}>
                      {editRequest.status === 'PENDING'
                        ? `${editRequest.employee_name} says: "${editRequest.reason}"`
                        : editRequest.status === 'APPROVED'
                          ? `Allowed by ${editRequest.decided_by_name || 'a manager'} — one save, until ${formatDateTime(editRequest.grant_expires_at)}.`
                          : `${editRequest.status.toLowerCase()} — ${editRequest.decision_reason || 'no reason recorded'}.`}
                    </p>
                    {editRequest.status === 'PENDING' && (
                      <>
                        <div className={calcStyles.field}>
                          <label className={calcStyles.label} htmlFor="decision-reason">
                            Your reason <span className={calcStyles.small}>(required either way — the employee sees it)</span>
                          </label>
                          <Textarea id="decision-reason" rows={2} value={decisionReason} onChange={(e) => setDecisionReason(e.target.value)} />
                        </div>
                        <div className={styles.footerActions}>
                          <Button variant="success" onClick={() => decideEdit('APPROVED')} disabled={dialogSaving}>
                            Allow one edit
                          </Button>
                          <Button variant="secondary" onClick={() => decideEdit('REJECTED')} disabled={dialogSaving}>
                            Refuse
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Reading and editing are different jobs, so they get
                    different components. A disabled form used to serve both,
                    which on the Sales template meant reading twenty-one
                    greyed-out number inputs to find the three that mattered.
                    The form is still underneath, collapsed, because the grid
                    is where every cell and the auto drill-down live. */}
                {dialog.kind === 'view' ? (
                  <>
                    {/* istToday(), not `date` — `date` is whichever day the
                        manager is looking at, and the fallback derivation
                        wants the actual today. */}
                    <DailyReportReadView
                      report={dialogReport}
                      template={dialogTemplate}
                      today={istToday()}
                      employeeId={dialog.row.employee_id}
                    />
                    <details className={styles.detailsBlock}>
                      <summary className={styles.detailsSummary}>
                        <Table2 size={15} />
                        {dialogTemplate.layout === 'matrix' ? 'Full grid, every cell' : 'Full form view'}
                      </summary>
                      <div className={styles.detailsBody}>
                        <DailyReportForm
                          template={dialogTemplate}
                          value={dialogPayload}
                          onChange={setDialogPayload}
                          issues={dialogIssues}
                          disabled
                          reportDate={dialogReport.report_date}
                          employeeId={dialog.row.employee_id}
                        />
                      </div>
                    </details>
                  </>
                ) : (
                  <>
                  {dialogRestored}
                  <DailyReportForm
                    template={dialogTemplate}
                    value={dialogPayload}
                    onChange={typeInDialog}
                    issues={dialogIssues}
                    disabled={false}
                    reportDate={dialogReport.report_date}
                    employeeId={dialog.row.employee_id}
                  />
                  </>
                )}

                {/* Collapsed: useful when something looks wrong, noise otherwise.
                    Mirrors the same panel on the employee's own page. */}
                {dialogRevisions.length > 0 && (
                  <details className={styles.detailsBlock}>
                    <summary className={styles.detailsSummary}>
                      <History size={15} />
                      Change history
                      <span className={styles.detailsCount}>({dialogRevisions.length})</span>
                    </summary>
                    <div className={styles.detailsBody}>
                      <div className={historyStyles.tableWrap}>
                        <table className={historyStyles.table}>
                          <thead>
                            <tr><th>When</th><th>Who</th><th>Action</th><th>Note</th></tr>
                          </thead>
                          <tbody>
                            {dialogRevisions.map((revision) => (
                              <tr key={revision.id}>
                                <td>{formatDateTime(revision.at)}</td>
                                <td>{revision.actor_name || '—'}</td>
                                <td>{revision.action.replace(/_/g, ' ')}</td>
                                <td>{revision.note || '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </details>
                )}

              </>
            )
          )}
        </Modal>
      )}
    </>
  );
}
