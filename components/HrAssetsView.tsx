'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Download, FileSpreadsheet, FileText, Package, Plus, Trash2 } from 'lucide-react';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import StatTile from './ui/StatTile';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown, { DropdownOption } from './ui/Dropdown';
import SegmentedToggle from './ui/SegmentedToggle';
import Modal from './ui/Modal';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { SkeletonTable } from './ui/Skeleton';
import { RefreshButton } from './ui/ListControls';
import { useToast } from './ui/ToastProvider';
import { useConfirm } from './ui/ConfirmDialog';
import s from './hrAssets.module.css';
import { exportListToPdf } from '@/lib/exportPdf';
import { toCsv } from '@/lib/csv';
import {
  ASSET_CONDITION_LABEL,
  ASSET_REPORT_HEADERS,
  ASSET_STATUS_LABEL,
  assetReportRow,
  formatAssetDate,
  type AssetCondition,
  type AssetEmployee,
  type AssetHandler,
  type AssetMasterItem,
  type AssetStatus,
  type EmployeeAssetRecord
} from '@/lib/assetShared';

// HR → Asset Management. Four tabs:
//   Employee Assets  pick an employee (Employee ID dropdown), see their details
//                    filled in, assign one or more assets, edit / return /
//                    replace a record. Replacing keeps the old record.
//   Asset Report     employee-wise report: view, Excel, PDF, CSV.
//   Asset Master     the asset names offered when assigning.
//   Handlers         admins only — who else may handle assets, for whom.

type Tab = 'employees' | 'report' | 'master' | 'handlers';

interface Props {
  isAdmin: boolean;
  canEditMaster: boolean;
  /** The asset departments a handler is limited to (e.g. ['IT']); null = every item. */
  handledDepartments: string[] | null;
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error || `Request failed (${res.status})`);
  return data as T;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

/** Today as YYYY-MM-DD in the viewer's own time zone. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const employeeLabel = (e: Pick<AssetEmployee, 'employee_code' | 'name'>) => (e.employee_code ? `${e.employee_code} — ${e.name}` : e.name);

// ---------------------------------------------------------------------------
// One asset line of a form

interface LineForm {
  key: string;
  assetMasterId: string;
  brandModel: string;
  serialNo: string;
  condition: AssetCondition;
  issueDate: string;
  handoverDate: string;
  remarks: string;
}

let lineSeq = 0;
const newLine = (patch: Partial<LineForm> = {}): LineForm => ({
  key: `line-${++lineSeq}`,
  assetMasterId: '',
  brandModel: '',
  serialNo: '',
  condition: 'new',
  issueDate: today(),
  handoverDate: '',
  remarks: '',
  ...patch
});

const linePayload = (l: LineForm) => ({
  assetMasterId: l.assetMasterId,
  brandModel: l.brandModel,
  serialNo: l.serialNo,
  condition: l.condition,
  issueDate: l.issueDate,
  handoverDate: l.handoverDate || null,
  remarks: l.remarks
});

function AssetLineFields({
  line,
  onChange,
  master,
  showHandover = true,
  showRemarks = false,
  handoverHint
}: {
  line: LineForm;
  onChange: (patch: Partial<LineForm>) => void;
  master: AssetMasterItem[];
  showHandover?: boolean;
  showRemarks?: boolean;
  handoverHint?: string;
}) {
  const options: DropdownOption[] = master.map((m) => ({ value: m.id, label: m.description, group: m.department, disabled: !m.is_active && m.id !== line.assetMasterId }));
  const picked = master.find((m) => m.id === line.assetMasterId);
  return (
    <div className={s.grid}>
      <label className={s.field}>
        <span>Assets Description *</span>
        <Dropdown value={line.assetMasterId} onChange={(v) => onChange({ assetMasterId: v })} options={options} placeholder="Select asset…" searchable fullWidth required />
      </label>
      <label className={s.field}>
        <span>Assets Department <span className={s.auto}>auto</span></span>
        <input readOnly value={picked?.department ?? ''} placeholder="Filled from the asset" />
      </label>
      <label className={s.field}>
        <span>Brand / Model</span>
        <input value={line.brandModel} maxLength={160} onChange={(e) => onChange({ brandModel: e.target.value })} placeholder="e.g. Dell Latitude 5440" />
      </label>
      <label className={s.field}>
        <span>Serial No.</span>
        <input value={line.serialNo} maxLength={120} onChange={(e) => onChange({ serialNo: e.target.value })} placeholder="e.g. 5CG1234XYZ" />
      </label>
      <div className={s.field}>
        <span>Condition *</span>
        <div className={s.radioRow} role="radiogroup" aria-label="Condition">
          {(['new', 'old'] as const).map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={line.condition === c}
              className={`${s.radioBtn} ${line.condition === c ? s.radioBtnActive : ''}`}
              onClick={() => onChange({ condition: c })}
            >
              {ASSET_CONDITION_LABEL[c]}
            </button>
          ))}
        </div>
      </div>
      <label className={s.field}>
        <span>Issue Date *</span>
        <input type="date" value={line.issueDate} onChange={(e) => onChange({ issueDate: e.target.value })} required />
      </label>
      {showHandover && (
        <label className={s.field}>
          <span>Handover Date</span>
          <input type="date" value={line.handoverDate} min={line.issueDate || undefined} onChange={(e) => onChange({ handoverDate: e.target.value })} />
          {handoverHint && <small className={s.muted}>{handoverHint}</small>}
        </label>
      )}
      {showRemarks && (
        <label className={s.field}>
          <span>Remarks</span>
          <input value={line.remarks} maxLength={2000} onChange={(e) => onChange({ remarks: e.target.value })} placeholder="Optional" />
        </label>
      )}
    </div>
  );
}

function EmployeeFacts({ employee }: { employee: AssetEmployee | undefined }) {
  const facts: [string, string][] = [
    ['Employee ID', employee?.employee_code || '—'],
    ['Employee Name', employee?.name || '—'],
    ['Designation', employee?.designation || '—'],
    ['Department', employee?.department || '—'],
    ['Location', employee?.location || '—']
  ];
  return (
    <div className={s.employeeCard}>
      {facts.map(([label, value]) => (
        <div key={label} className={s.fact}>
          <span className={s.factLabel}>{label}{label !== 'Employee ID' && <span className={s.auto}>auto</span>}</span>
          <span className={s.factValue}>{value}</span>
        </div>
      ))}
    </div>
  );
}

const statusPill = (status: AssetStatus) => <span className={`${s.pill} ${s[`pill_${status}`]}`}>{ASSET_STATUS_LABEL[status]}</span>;

// ---------------------------------------------------------------------------

interface ReportFilters {
  q: string;
  employeeId: string;
  department: string;
  assetDepartment: string;
  status: '' | AssetStatus;
  from: string;
  to: string;
}
const EMPTY_FILTERS: ReportFilters = { q: '', employeeId: '', department: '', assetDepartment: '', status: '', from: '', to: '' };

/** The same rules as lib/assetRoute.ts's parseRecordFilters + the store's SQL, so screen and Excel agree. */
function applyFilters(rows: EmployeeAssetRecord[], f: ReportFilters): EmployeeAssetRecord[] {
  const q = f.q.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (!f.employeeId || r.employee_id === f.employeeId) &&
      (!f.department || r.department.toLowerCase() === f.department.toLowerCase()) &&
      (!f.assetDepartment || r.asset_department.toLowerCase() === f.assetDepartment.toLowerCase()) &&
      (!f.status || r.status === f.status) &&
      (!f.from || r.issue_date >= f.from) &&
      (!f.to || r.issue_date <= f.to) &&
      (!q || [r.employee_name, r.employee_code, r.asset_description, r.brand_model, r.serial_no].some((v) => v.toLowerCase().includes(q)))
  );
}

function filterQuery(f: ReportFilters): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  return p.toString();
}

export default function HrAssetsView({ isAdmin, canEditMaster, handledDepartments }: Props) {
  const toast = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useState<Tab>('employees');

  const [employees, setEmployees] = useState<AssetEmployee[]>([]);
  const [master, setMaster] = useState<AssetMasterItem[]>([]);
  const [records, setRecords] = useState<EmployeeAssetRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Every setState here comes after an await (refresh() raises the spinner),
  // so calling it from the mount effect below is not a cascading render.
  const load = useCallback(async () => {
    try {
      const [emps, mst, recs] = await Promise.all([
        api<AssetEmployee[]>('/api/hr/assets/employees'),
        api<AssetMasterItem[]>(`/api/hr/assets/master${canEditMaster ? '?all=1' : ''}`),
        api<EmployeeAssetRecord[]>('/api/hr/assets')
      ]);
      setEmployees(emps);
      setMaster(mst);
      setRecords(recs);
      setLoadError('');
    } catch (e) {
      setLoadError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [canEditMaster]);

  const refresh = useCallback(() => {
    setLoading(true);
    load();
  }, [load]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- every setState in load() follows an await
    load();
  }, [load]);

  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const employeeOptions: DropdownOption[] = useMemo(
    () => employees.map((e) => ({ value: e.id, label: employeeLabel(e), description: [e.designation, e.department].filter(Boolean).join(' · ') })),
    [employees]
  );

  const counts = useMemo(
    () => ({
      employees: new Set(records.filter((r) => r.status === 'issued').map((r) => r.employee_id)).size,
      issued: records.filter((r) => r.status === 'issued').length,
      returned: records.filter((r) => r.status === 'returned').length,
      replaced: records.filter((r) => r.status === 'replaced').length
    }),
    [records]
  );

  // ----- Employee Assets tab -------------------------------------------------
  const [selectedEmployee, setSelectedEmployee] = useState('');
  const [search, setSearch] = useState('');
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignEmployee, setAssignEmployee] = useState('');
  const [assignLines, setAssignLines] = useState<LineForm[]>([]);
  const [editing, setEditing] = useState<{ record: EmployeeAssetRecord; line: LineForm } | null>(null);
  const [replacing, setReplacing] = useState<{ record: EmployeeAssetRecord; line: LineForm } | null>(null);
  const [saving, setSaving] = useState(false);

  const visibleRecords = useMemo(() => {
    const base = selectedEmployee ? records.filter((r) => r.employee_id === selectedEmployee) : records;
    const q = search.trim().toLowerCase();
    const filtered = q ? base.filter((r) => [r.employee_name, r.employee_code, r.asset_description, r.brand_model, r.serial_no].some((v) => v.toLowerCase().includes(q))) : base;
    // Current assets first, then the history (returned / replaced).
    return [...filtered].sort((a, b) => Number(a.status !== 'issued') - Number(b.status !== 'issued'));
  }, [records, selectedEmployee, search]);
  const recordPager = usePagination(visibleRecords);

  const activeMaster = master.filter((m) => m.is_active);

  function openAssign() {
    setAssignEmployee(selectedEmployee);
    setAssignLines([newLine()]);
    setAssignOpen(true);
  }

  async function submitAssign(e: FormEvent) {
    e.preventDefault();
    if (!assignEmployee) return toast.error('Choose an employee');
    if (assignLines.some((l) => !l.assetMasterId)) return toast.error('Choose the asset description for every line');
    setSaving(true);
    try {
      await api('/api/hr/assets', { method: 'POST', body: JSON.stringify({ employeeId: assignEmployee, items: assignLines.map(linePayload) }) });
      toast.success(assignLines.length > 1 ? `${assignLines.length} assets assigned` : 'Asset assigned');
      setAssignOpen(false);
      // The page's Employee ID filter is left as the user set it — assigning
      // to someone must not switch the list over to that employee.
      await load();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  function startEdit(r: EmployeeAssetRecord) {
    setEditing({
      record: r,
      line: newLine({
        assetMasterId: r.asset_master_id ?? '',
        brandModel: r.brand_model,
        serialNo: r.serial_no,
        condition: r.condition,
        issueDate: r.issue_date,
        handoverDate: r.handover_date ?? '',
        remarks: r.remarks
      })
    });
  }

  async function submitEdit(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    if (!editing.line.assetMasterId) return toast.error('Choose the asset description');
    setSaving(true);
    try {
      await api(`/api/hr/assets/${editing.record.id}`, { method: 'PATCH', body: JSON.stringify(linePayload(editing.line)) });
      toast.success('Asset record updated');
      setEditing(null);
      await load();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  function startReplace(r: EmployeeAssetRecord) {
    const stillOffered = master.some((m) => m.id === r.asset_master_id && m.is_active);
    setReplacing({ record: r, line: newLine({ assetMasterId: stillOffered ? r.asset_master_id ?? '' : '', condition: 'new' }) });
  }

  async function submitReplace(e: FormEvent) {
    e.preventDefault();
    if (!replacing) return;
    if (!replacing.line.assetMasterId) return toast.error('Choose the asset description');
    setSaving(true);
    try {
      await api(`/api/hr/assets/${replacing.record.id}/replace`, { method: 'POST', body: JSON.stringify({ ...linePayload(replacing.line), handoverDate: null }) });
      toast.success('Replacement issued — the previous record is kept as history');
      setReplacing(null);
      await load();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  async function removeRecord(r: EmployeeAssetRecord) {
    const ok = await confirm({
      title: 'Delete this asset record?',
      message: `${r.asset_description} issued to ${r.employee_name} on ${formatAssetDate(r.issue_date)} will be removed. Use this only for an entry made by mistake — to record a return, set the handover date instead.`,
      confirmLabel: 'Delete',
      danger: true
    });
    if (!ok) return;
    try {
      await api(`/api/hr/assets/${r.id}`, { method: 'DELETE' });
      toast.success('Asset record deleted');
      await load();
    } catch (err) {
      toast.error(errorText(err));
    }
  }

  const recordColumns: TableColumn<EmployeeAssetRecord>[] = [
    ...(selectedEmployee
      ? []
      : [{
          key: 'employee',
          header: 'Employee',
          render: (r: EmployeeAssetRecord) => (
            <div className={s.personText}>
              <span className={s.strong}>{r.employee_name}</span>
              <span className={s.sub}>{[r.employee_code, r.department].filter(Boolean).join(' · ') || '—'}</span>
            </div>
          )
        }]),
    {
      key: 'asset',
      header: 'Asset',
      render: (r) => (
        <div className={s.personText}>
          <span className={s.strong}>{r.asset_description}</span>
          <span className={s.sub}>{r.asset_department}{r.replaces_id ? ' · replacement' : ''}</span>
        </div>
      )
    },
    { key: 'brand', header: 'Brand / Model', render: (r) => r.brand_model || <span className={s.muted}>—</span> },
    { key: 'serial', header: 'Serial No.', render: (r) => r.serial_no || <span className={s.muted}>—</span> },
    { key: 'condition', header: 'Condition', render: (r) => ASSET_CONDITION_LABEL[r.condition] },
    { key: 'issue', header: 'Issue Date', cellClassName: s.nowrap, render: (r) => formatAssetDate(r.issue_date) },
    { key: 'handover', header: 'Handover Date', cellClassName: s.nowrap, render: (r) => formatAssetDate(r.handover_date) || <span className={s.muted}>—</span> },
    { key: 'status', header: 'Status', render: (r) => statusPill(r.status) },
    {
      key: 'actions',
      header: '',
      render: (r) => (
        <div className={s.rowActions}>
          <CommonButton variant="link" size="sm" onClick={(e) => { e.stopPropagation(); startEdit(r); }}>
            {r.status === 'issued' ? 'Edit / Return' : 'Edit'}
          </CommonButton>
          {r.status !== 'replaced' && (
            <CommonButton variant="link" size="sm" onClick={(e) => { e.stopPropagation(); startReplace(r); }}>
              {r.status === 'issued' ? 'Replace' : 'Re-issue'}
            </CommonButton>
          )}
          {isAdmin && (
            <CommonButton variant="ghost" size="sm" iconOnly aria-label="Delete record" title="Delete record" onClick={(e) => { e.stopPropagation(); removeRecord(r); }}>
              <Trash2 />
            </CommonButton>
          )}
        </div>
      )
    }
  ];

  // ----- Report tab ----------------------------------------------------------
  const [filters, setFilters] = useState<ReportFilters>(EMPTY_FILTERS);
  const reportRows = useMemo(() => applyFilters(records, filters), [records, filters]);
  const indexedReport = useMemo(() => reportRows.map((record, index) => ({ record, index })), [reportRows]);
  const reportPager = usePagination(indexedReport);
  const departmentOptions = useMemo(() => [...new Set(records.map((r) => r.department).filter(Boolean))].sort().map((d) => ({ value: d, label: d })), [records]);
  const assetDepartmentOptions = useMemo(
    () => [...new Set([...master.map((m) => m.department), ...records.map((r) => r.asset_department)])].sort().map((d) => ({ value: d, label: d })),
    [master, records]
  );
  const reportEmployeeOptions = useMemo(() => {
    const seen = new Map<string, DropdownOption>();
    for (const r of records) if (!seen.has(r.employee_id)) seen.set(r.employee_id, { value: r.employee_id, label: employeeLabel({ employee_code: r.employee_code, name: r.employee_name }) });
    return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [records]);

  const reportColumns: TableColumn<{ record: EmployeeAssetRecord; index: number }>[] = ASSET_REPORT_HEADERS.map((header, col) => ({
    key: header,
    header,
    cellClassName: col >= 9 ? s.nowrap : undefined,
    render: ({ record, index }) => (header === 'Status' ? statusPill(record.status) : assetReportRow(record, index)[col] || <span className={s.muted}>—</span>)
  }));

  const fileStem = `assets-report-${today()}`;
  async function downloadPdf() {
    try {
      await exportListToPdf('Assets Report', [...ASSET_REPORT_HEADERS], reportRows.map(assetReportRow), `${fileStem}.pdf`);
    } catch (err) {
      toast.error(errorText(err));
    }
  }
  const [exporting, setExporting] = useState(false);
  async function downloadExcel() {
    setExporting(true);
    try {
      const res = await fetch(`/api/hr/assets/export?${filterQuery(filters)}`);
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'Could not build the Excel file');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `${fileStem}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setExporting(false);
    }
  }
  function downloadCsv() {
    const blob = new Blob(['﻿' + toCsv([...ASSET_REPORT_HEADERS], reportRows.map(assetReportRow))], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileStem}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
  const setFilter = (patch: Partial<ReportFilters>) => setFilters((f) => ({ ...f, ...patch }));

  // ----- Asset Master tab ----------------------------------------------------
  const [newMaster, setNewMaster] = useState({ department: '', description: '' });
  const [editingMaster, setEditingMaster] = useState<AssetMasterItem | null>(null);
  const masterDepartments = useMemo(() => [...new Set(master.map((m) => m.department))].sort(), [master]);

  async function addMaster(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await api('/api/hr/assets/master', { method: 'POST', body: JSON.stringify(newMaster) });
      toast.success('Asset added to the master list');
      setNewMaster({ department: newMaster.department, description: '' });
      await load();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  async function patchMaster(item: AssetMasterItem, patch: Partial<AssetMasterItem>, message: string) {
    setSaving(true);
    try {
      await api(`/api/hr/assets/master/${item.id}`, { method: 'PATCH', body: JSON.stringify(patch) });
      toast.success(message);
      setEditingMaster(null);
      await load();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  async function deleteMaster(item: AssetMasterItem) {
    const ok = await confirm({
      title: 'Remove this asset name?',
      message: `"${item.description}" (${item.department}) will no longer be offered when assigning. Records already issued keep their asset name.`,
      confirmLabel: 'Remove',
      danger: true
    });
    if (!ok) return;
    try {
      await api(`/api/hr/assets/master/${item.id}`, { method: 'DELETE' });
      toast.success('Asset name removed');
      await load();
    } catch (err) {
      toast.error(errorText(err));
    }
  }

  const masterRows = useMemo(() => master.map((item, index) => ({ item, index })), [master]);
  const masterColumns: TableColumn<{ item: AssetMasterItem; index: number }>[] = [
    { key: 'sr', header: 'Sr. No.', render: ({ index }) => index + 1 },
    { key: 'department', header: 'Department', render: ({ item }) => item.department },
    { key: 'description', header: 'Asset Description', render: ({ item }) => <span className={s.strong}>{item.description}</span> },
    {
      key: 'status',
      header: 'Status',
      render: ({ item }) => (item.is_active ? <span className={`${s.pill} ${s.pill_issued}`}>Active</span> : <span className={`${s.pill} ${s.pill_inactive}`}>Hidden</span>)
    },
    ...(canEditMaster
      ? [{
          key: 'actions',
          header: '',
          render: ({ item }: { item: AssetMasterItem }) => (
            <div className={s.rowActions}>
              <CommonButton variant="link" size="sm" onClick={() => setEditingMaster({ ...item })}>Edit</CommonButton>
              <CommonButton variant="link" size="sm" onClick={() => patchMaster(item, { is_active: !item.is_active }, item.is_active ? 'Hidden from the dropdown' : 'Shown in the dropdown again')}>
                {item.is_active ? 'Hide' : 'Show'}
              </CommonButton>
              <CommonButton variant="ghost" size="sm" iconOnly aria-label="Remove asset name" title="Remove" onClick={() => deleteMaster(item)}>
                <Trash2 />
              </CommonButton>
            </div>
          )
        }]
      : [])
  ];

  // ----- Handlers tab (admins) -----------------------------------------------
  const [handlers, setHandlers] = useState<AssetHandler[]>([]);
  const [assetDepartments, setAssetDepartments] = useState<string[]>([]);
  const [handlersLoaded, setHandlersLoaded] = useState(false);
  const [handlerForm, setHandlerForm] = useState<{ id?: string; userId: string; assetDepartments: string[] } | null>(null);

  const loadHandlers = useCallback(async () => {
    try {
      const data = await api<{ handlers: AssetHandler[]; assetDepartments: string[] }>('/api/hr/assets/handlers');
      setHandlers(data.handlers);
      setAssetDepartments(data.assetDepartments);
      setHandlersLoaded(true);
    } catch (err) {
      toast.error(errorText(err));
    }
  }, [toast]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- every setState in loadHandlers() follows an await
    if (isAdmin && tab === 'handlers' && !handlersLoaded) loadHandlers();
  }, [isAdmin, tab, handlersLoaded, loadHandlers]);

  // A handler may still hold a department that was since removed from the
  // master — keep it selectable so editing them doesn't silently drop it.
  const assetDepartmentChoices: DropdownOption[] = useMemo(() => {
    const names = new Map(assetDepartments.map((d) => [d.toLowerCase(), d]));
    for (const d of handlerForm?.assetDepartments ?? []) if (!names.has(d.toLowerCase())) names.set(d.toLowerCase(), d);
    return [...names.values()].map((d) => ({ value: d, label: d }));
  }, [assetDepartments, handlerForm]);

  async function submitHandler(e: FormEvent) {
    e.preventDefault();
    if (!handlerForm) return;
    if (!handlerForm.userId) return toast.error('Choose the person');
    if (!handlerForm.assetDepartments.length) return toast.error('Choose at least one asset department');
    setSaving(true);
    try {
      const { id, ...body } = handlerForm;
      await api(id ? `/api/hr/assets/handlers/${id}` : '/api/hr/assets/handlers', { method: id ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      toast.success(id ? 'Handler updated' : 'Handler added');
      setHandlerForm(null);
      await loadHandlers();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  async function removeHandler(h: AssetHandler) {
    const ok = await confirm({ title: 'Remove asset handler?', message: `${h.user_name} will no longer be able to open Asset Management.`, confirmLabel: 'Remove', danger: true });
    if (!ok) return;
    try {
      await api(`/api/hr/assets/handlers/${h.id}`, { method: 'DELETE' });
      toast.success('Handler removed');
      await loadHandlers();
    } catch (err) {
      toast.error(errorText(err));
    }
  }

  const handlerColumns: TableColumn<AssetHandler>[] = [
    {
      key: 'person',
      header: 'Person',
      render: (h) => (
        <div className={s.personText}>
          <span className={s.strong}>{h.user_name}</span>
          <span className={s.sub}>{h.username}</span>
        </div>
      )
    },
    {
      key: 'handles',
      header: 'Handles asset items of',
      render: (h) => (
        <div className={s.chips}>
          {h.asset_departments.map((d) => <span key={d} className={`${s.pill} ${s.pill_dept}`}>{d}</span>)}
        </div>
      )
    },
    {
      key: 'actions',
      header: '',
      render: (h) => (
        <div className={s.rowActions}>
          <CommonButton variant="link" size="sm" onClick={() => setHandlerForm({ id: h.id, userId: h.user_id, assetDepartments: h.asset_departments })}>
            Edit
          </CommonButton>
          <CommonButton variant="ghost" size="sm" iconOnly aria-label="Remove handler" title="Remove" onClick={() => removeHandler(h)}>
            <Trash2 />
          </CommonButton>
        </div>
      )
    }
  ];

  // ---------------------------------------------------------------------------

  const tabs: { value: Tab; label: string }[] = [
    { value: 'employees', label: 'Employee Assets' },
    { value: 'report', label: 'Asset Report' },
    { value: 'master', label: 'Asset Master' },
    ...(isAdmin ? [{ value: 'handlers' as Tab, label: 'Handlers' }] : [])
  ];

  const selected = selectedEmployee ? employeeById.get(selectedEmployee) : undefined;
  const assignTarget = assignEmployee ? employeeById.get(assignEmployee) : undefined;

  return (
    <AppShell
      fillPage
      title="Asset Management"
      subtitle={
        handledDepartments
          ? `You handle ${handledDepartments.join(', ')} assets — issue them to any employee and keep their history.`
          : 'Issue company assets to employees, keep replacement history, and export the employee-wise asset report.'
      }
    >
      <div className={s.tabRow}>
        <SegmentedToggle<Tab> value={tab} onChange={setTab} options={tabs} />
      </div>

      {loading && records.length === 0 && !loadError ? (
        <SkeletonTable columns={8} rows={6} />
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={refresh} />
      ) : (
        <>
          {tab === 'employees' && (
            <>
              <div className={s.statRow}>
                <StatTile value={counts.employees} label="Employees holding assets" tone="brand" />
                <StatTile value={counts.issued} label="Assets issued now" tone="success" />
                <StatTile value={counts.returned} label="Returned" tone="default" />
                <StatTile value={counts.replaced} label="Replaced" tone={counts.replaced ? 'warning' : 'default'} />
              </div>

              <FilterBar>
                <Dropdown
                  value={selectedEmployee}
                  onChange={setSelectedEmployee}
                  options={employeeOptions}
                  placeholder="All employees"
                  label="Employee ID"
                  searchable
                  clearable
                />
                <SearchInput value={search} onChange={setSearch} placeholder="Search asset, brand, serial no…" />
                <RefreshButton onRefresh={refresh} loading={loading} pushRight />
                <CommonButton variant="primary" leadingIcon={<Plus />} onClick={openAssign} disabled={!employees.length || !activeMaster.length}>
                  Assign assets
                </CommonButton>
              </FilterBar>

              {selected && <EmployeeFacts employee={selected} />}

              <Table
                columns={recordColumns}
                rows={recordPager.rows}
                rowKey={(r) => r.id}
                rowClassName={(r) => (r.status === 'issued' ? undefined : s.historyRow)}
                onRowClick={selectedEmployee ? undefined : (r) => setSelectedEmployee(r.employee_id)}
                empty={
                  <EmptyState
                    icon={Package}
                    title={selected ? `No assets issued to ${selected.name} yet` : records.length ? 'No assets match' : 'No assets issued yet'}
                    message={selected ? 'Use "Assign assets" to issue one or more assets.' : 'Pick an employee and use "Assign assets" to get started.'}
                  />
                }
              />
              <TablePager {...recordPager.props} noun="records" />
            </>
          )}

          {tab === 'report' && (
            <>
              <FilterBar>
                <SearchInput value={filters.q} onChange={(q) => setFilter({ q })} placeholder="Search employee, asset, serial no…" />
                <Dropdown value={filters.employeeId} onChange={(employeeId) => setFilter({ employeeId })} options={reportEmployeeOptions} placeholder="All employees" label="Employee" searchable clearable />
                <Dropdown value={filters.department} onChange={(department) => setFilter({ department })} options={departmentOptions} placeholder="All departments" label="Department" clearable />
                <Dropdown value={filters.assetDepartment} onChange={(assetDepartment) => setFilter({ assetDepartment })} options={assetDepartmentOptions} placeholder="All" label="Assets dept." clearable />
                <Dropdown<AssetStatus>
                  value={filters.status}
                  onChange={(status) => setFilter({ status })}
                  options={(['issued', 'returned', 'replaced'] as const).map((v) => ({ value: v, label: ASSET_STATUS_LABEL[v] }))}
                  placeholder="Any status"
                  label="Status"
                  clearable
                />
              </FilterBar>
              <FilterBar>
                <label className={s.field}>
                  <span>Issued from</span>
                  <input type="date" value={filters.from} onChange={(e) => setFilter({ from: e.target.value })} />
                </label>
                <label className={s.field}>
                  <span>Issued to</span>
                  <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => setFilter({ to: e.target.value })} />
                </label>
                {Object.values(filters).some(Boolean) && (
                  <CommonButton variant="link" size="sm" onClick={() => setFilters(EMPTY_FILTERS)}>
                    Clear filters
                  </CommonButton>
                )}
                <span className={s.pushRight} />
                <CommonButton
                  variant="secondary"
                  leadingIcon={<FileSpreadsheet />}
                  disabled={!reportRows.length}
                  loading={exporting}
                  loadingLabel="Exporting…"
                  onClick={downloadExcel}
                >
                  Export Excel
                </CommonButton>
                <CommonButton variant="secondary" leadingIcon={<FileText />} onClick={downloadPdf} disabled={!reportRows.length}>
                  Download PDF
                </CommonButton>
                <CommonButton variant="secondary" leadingIcon={<Download />} onClick={downloadCsv} disabled={!reportRows.length}>
                  CSV
                </CommonButton>
              </FilterBar>

              <Table
                columns={reportColumns}
                rows={reportPager.rows}
                rowKey={({ record }) => record.id}
                empty={<EmptyState icon={Package} title={records.length ? 'No assets match these filters' : 'No assets issued yet'} message="The report lists every asset record, current and past." />}
              />
              <TablePager {...reportPager.props} noun="records" />
            </>
          )}

          {tab === 'master' && (
            <>
              {canEditMaster ? (
                <form className={s.inlineForm} onSubmit={addMaster}>
                  <label className={s.field}>
                    <span>Assets Department *</span>
                    <input list="asset-departments" value={newMaster.department} maxLength={60} onChange={(e) => setNewMaster({ ...newMaster, department: e.target.value })} placeholder="e.g. IT" required />
                    <datalist id="asset-departments">
                      {masterDepartments.map((d) => <option key={d} value={d} />)}
                    </datalist>
                  </label>
                  <label className={s.field}>
                    <span>Asset Description *</span>
                    <input value={newMaster.description} maxLength={120} onChange={(e) => setNewMaster({ ...newMaster, description: e.target.value })} placeholder="e.g. Monitor" required />
                  </label>
                  <CommonButton type="submit" variant="primary" leadingIcon={<Plus />} loading={saving} loadingLabel="Adding…">
                    Add asset
                  </CommonButton>
                </form>
              ) : (
                <div className={s.notice}>These are the assets you can choose from when assigning. An admin or the HR Manager maintains this list.</div>
              )}
              <Table
                columns={masterColumns}
                rows={masterRows}
                rowKey={({ item }) => item.id}
                rowClassName={({ item }) => (item.is_active ? undefined : s.historyRow)}
                empty={<EmptyState icon={Package} title="No asset names yet" message="Add the assets your company issues." />}
              />
            </>
          )}

          {tab === 'handlers' && isAdmin && (
            <>
              <div className={s.notice}>
                Admins and the HR Manager (set in Department Master) can always manage every asset. Add anyone else here and choose which asset items they handle — for example IT items to your IT person and Admin items to your admin person. A handler can issue those items to any employee, and sees only those items&apos; records.
              </div>
              <FilterBar>
                <RefreshButton onRefresh={loadHandlers} pushRight />
                <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setHandlerForm({ userId: '', assetDepartments: [] })} disabled={!handlersLoaded}>
                  Add handler
                </CommonButton>
              </FilterBar>
              {!handlersLoaded ? (
                <SkeletonTable columns={3} rows={3} />
              ) : (
                <Table
                  columns={handlerColumns}
                  rows={handlers}
                  rowKey={(h) => h.id}
                  empty={<EmptyState icon={Package} title="No asset handlers yet" message="Only admins and the HR Manager can manage assets until you add someone — e.g. an IT person for IT items." />}
                />
              )}
            </>
          )}
        </>
      )}

      {assignOpen && (
        <Modal
          title="Assign assets"
          ariaLabel="Assign assets to an employee"
          size="wide"
          onClose={() => setAssignOpen(false)}
          dismissible={!saving}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setAssignOpen(false)} disabled={saving}>Cancel</CommonButton>
              <CommonButton type="submit" form="asset-assign-form" variant="primary" loading={saving} loadingLabel="Saving…">
                {assignLines.length > 1 ? `Assign ${assignLines.length} assets` : 'Assign asset'}
              </CommonButton>
            </>
          }
        >
          <form id="asset-assign-form" onSubmit={submitAssign}>
            <div className={s.grid}>
              <label className={s.field}>
                <span>Employee ID *</span>
                <Dropdown value={assignEmployee} onChange={setAssignEmployee} options={employeeOptions} placeholder="Select employee…" searchable fullWidth required />
              </label>
            </div>
            <div className={s.section}>
              <EmployeeFacts employee={assignTarget} />
            </div>
            <div className={s.section}>
              <div className={s.sectionTitle}>Assets</div>
              {assignLines.map((line, i) => (
                <div key={line.key} className={s.assetLine}>
                  <div className={s.assetLineHead}>
                    <span>Asset {i + 1}</span>
                    {assignLines.length > 1 && (
                      <CommonButton variant="ghost" size="sm" iconOnly aria-label={`Remove asset ${i + 1}`} title="Remove" onClick={() => setAssignLines(assignLines.filter((l) => l.key !== line.key))}>
                        <Trash2 />
                      </CommonButton>
                    )}
                  </div>
                  <AssetLineFields
                    line={line}
                    master={activeMaster}
                    onChange={(patch) => setAssignLines(assignLines.map((l) => (l.key === line.key ? { ...l, ...patch } : l)))}
                    handoverHint="Leave empty while the employee has it."
                  />
                </div>
              ))}
              <div>
                <CommonButton variant="secondary" size="sm" leadingIcon={<Plus />} onClick={() => setAssignLines([...assignLines, newLine({ issueDate: assignLines[assignLines.length - 1]?.issueDate || today() })])}>
                  Add another asset
                </CommonButton>
              </div>
            </div>
          </form>
        </Modal>
      )}

      {editing && (
        <Modal
          title="Edit asset record"
          ariaLabel="Edit asset record"
          size="wide"
          onClose={() => setEditing(null)}
          dismissible={!saving}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setEditing(null)} disabled={saving}>Cancel</CommonButton>
              <CommonButton type="submit" form="asset-edit-form" variant="primary" loading={saving} loadingLabel="Saving…">Save changes</CommonButton>
            </>
          }
        >
          <form id="asset-edit-form" onSubmit={submitEdit}>
            <EmployeeFacts employee={employeeById.get(editing.record.employee_id) ?? { id: editing.record.employee_id, employee_code: editing.record.employee_code, name: editing.record.employee_name, designation: editing.record.designation, department: editing.record.department, department_id: null, location: editing.record.location }} />
            <div className={s.section}>
              <AssetLineFields
                line={editing.line}
                master={master}
                showRemarks
                onChange={(patch) => setEditing({ ...editing, line: { ...editing.line, ...patch } })}
                handoverHint={editing.record.status === 'replaced' ? 'Replaced assets keep a handover date.' : 'Set it when the employee hands the asset back.'}
              />
            </div>
          </form>
        </Modal>
      )}

      {replacing && (
        <Modal
          title={replacing.record.status === 'issued' ? 'Replace asset' : 'Re-issue asset'}
          ariaLabel="Replace or re-issue asset"
          size="wide"
          onClose={() => setReplacing(null)}
          dismissible={!saving}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setReplacing(null)} disabled={saving}>Cancel</CommonButton>
              <CommonButton type="submit" form="asset-replace-form" variant="primary" loading={saving} loadingLabel="Saving…">Issue replacement</CommonButton>
            </>
          }
        >
          <form id="asset-replace-form" onSubmit={submitReplace}>
            <div className={s.notice}>
              <strong>{replacing.record.asset_description}</strong>
              {replacing.record.brand_model ? ` · ${replacing.record.brand_model}` : ''}
              {replacing.record.serial_no ? ` · S/N ${replacing.record.serial_no}` : ''} — issued to {replacing.record.employee_name} on {formatAssetDate(replacing.record.issue_date)}.
              <br />
              This record stays in the history, marked Replaced
              {replacing.record.handover_date ? '' : ', with its handover date set to the new issue date'}. A new record is created below.
            </div>
            <div className={s.section}>
              <div className={s.sectionTitle}>New asset</div>
              <AssetLineFields
                line={replacing.line}
                master={activeMaster}
                showHandover={false}
                showRemarks
                onChange={(patch) => setReplacing({ ...replacing, line: { ...replacing.line, ...patch } })}
              />
            </div>
          </form>
        </Modal>
      )}

      {editingMaster && (
        <Modal
          title="Edit asset name"
          ariaLabel="Edit asset name"
          onClose={() => setEditingMaster(null)}
          dismissible={!saving}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setEditingMaster(null)} disabled={saving}>Cancel</CommonButton>
              <CommonButton type="submit" form="asset-master-form" variant="primary" loading={saving} loadingLabel="Saving…">Save</CommonButton>
            </>
          }
        >
          <form
            id="asset-master-form"
            onSubmit={(e) => {
              e.preventDefault();
              patchMaster(editingMaster, { department: editingMaster.department, description: editingMaster.description }, 'Asset name updated');
            }}
          >
            <div className={s.grid}>
              <label className={s.field}>
                <span>Assets Department *</span>
                <input list="asset-departments-edit" value={editingMaster.department} maxLength={60} onChange={(e) => setEditingMaster({ ...editingMaster, department: e.target.value })} required />
                <datalist id="asset-departments-edit">
                  {masterDepartments.map((d) => <option key={d} value={d} />)}
                </datalist>
              </label>
              <label className={s.field}>
                <span>Asset Description *</span>
                <input value={editingMaster.description} maxLength={120} onChange={(e) => setEditingMaster({ ...editingMaster, description: e.target.value })} required />
              </label>
            </div>
            <p className={s.muted}>Records already issued keep the name they were issued with.</p>
          </form>
        </Modal>
      )}

      {handlerForm && (
        <Modal
          title={handlerForm.id ? 'Edit asset handler' : 'Add asset handler'}
          ariaLabel="Asset handler"
          size="wide"
          onClose={() => setHandlerForm(null)}
          dismissible={!saving}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setHandlerForm(null)} disabled={saving}>Cancel</CommonButton>
              <CommonButton type="submit" form="asset-handler-form" variant="primary" loading={saving} loadingLabel="Saving…">Save</CommonButton>
            </>
          }
        >
          <form id="asset-handler-form" onSubmit={submitHandler}>
            <div className={s.grid}>
              <label className={s.field}>
                <span>Person *</span>
                <Dropdown value={handlerForm.userId} onChange={(userId) => setHandlerForm({ ...handlerForm, userId })} options={employeeOptions} placeholder="Select person…" searchable fullWidth required />
              </label>
            </div>
            <div className={s.section}>
              <label className={s.field}>
                <span>Handles asset items of *</span>
                <Dropdown
                  multiselect
                  value={handlerForm.assetDepartments}
                  onChange={(assetDepartments) => setHandlerForm({ ...handlerForm, assetDepartments })}
                  options={assetDepartmentChoices}
                  placeholder="Select asset departments (e.g. IT)…"
                  fullWidth
                />
                <small className={s.muted}>They will see and issue only these items — for example, IT covers Laptop, Charger, Mouse… from the Asset Master.</small>
              </label>
            </div>
          </form>
        </Modal>
      )}
    </AppShell>
  );
}
