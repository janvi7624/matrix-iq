'use client';

import { useMemo, useState } from 'react';
import { Check, DoorOpen, Download, FileSpreadsheet, FileText, Users } from 'lucide-react';
import CommonButton from './ui/CommonButton';
import Dropdown, { DropdownOption } from './ui/Dropdown';
import Modal from './ui/Modal';
import SearchInput from './ui/SearchInput';
import { useToast } from './ui/ToastProvider';
import s from './hrAssets.module.css';
import { employeeLabel, errorText, today } from './hrAssetForm';
import { roomOptions, useRoomAssets } from './hrRoomAssets';
import {
  EMPTY_EMPLOYEE_FILTERS,
  EMPTY_OFFICE_FILTERS,
  employeeReportSection,
  hasFilters,
  officeReportSection,
  sectionTotalRow,
  type EmployeeReportFilters,
  type OfficeReportFilters
} from '@/lib/assetReport';
import { buildAssetReportXlsx } from '@/lib/assetReportXlsx';
import { ROOM_ITEM_LABEL, ROOM_ITEM_TYPES, type RoomItemType } from '@/lib/assetRooms';
import { ASSET_STATUS_LABEL, type AssetStatus, type EmployeeAssetRecord } from '@/lib/assetShared';
import { exportSectionsToPdf } from '@/lib/exportPdf';
import { downloadXlsx } from '@/lib/exportXlsx';
import { useOrgBranding } from '@/lib/shellDataStore';

const unique = (values: string[]): DropdownOption[] => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, label: v }));

interface FilterProps<F> {
  filters: F;
  onChange: (patch: Partial<F>) => void;
}

/** The employee report's filters — the same fields on the screen and in the export dialog. */
export function EmployeeReportFields({ records, filters, onChange }: FilterProps<EmployeeReportFilters> & { records: EmployeeAssetRecord[] }) {
  const options = useMemo(() => {
    const people = new Map(records.map((r) => [r.employee_id, employeeLabel({ employee_code: r.employee_code, name: r.employee_name })]));
    return {
      people: [...people].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
      departments: unique(records.map((r) => r.department)),
      assetDepartments: unique(records.map((r) => r.asset_department)),
      items: unique(records.map((r) => r.asset_description))
    };
  }, [records]);
  return (
    <>
      <SearchInput value={filters.q} onChange={(q) => onChange({ q })} placeholder="Search employee, asset, serial no…" />
      <Dropdown value={filters.employeeId} onChange={(employeeId) => onChange({ employeeId })} options={options.people} placeholder="All employees" label="Employee" searchable clearable />
      <Dropdown value={filters.department} onChange={(department) => onChange({ department })} options={options.departments} placeholder="All departments" label="Department" clearable />
      <Dropdown value={filters.assetDepartment} onChange={(assetDepartment) => onChange({ assetDepartment })} options={options.assetDepartments} placeholder="All assets depts." label="Assets dept." clearable />
      <Dropdown multiple value={filters.items} onChange={(items) => onChange({ items })} options={options.items} placeholder="All assets" label="Asset" clearable />
      <Dropdown<AssetStatus>
        value={filters.status}
        onChange={(status) => onChange({ status })}
        options={(['issued', 'returned', 'replaced'] as const).map((v) => ({ value: v, label: ASSET_STATUS_LABEL[v] }))}
        placeholder="Any status"
        label="Status"
        clearable
      />
    </>
  );
}

export function IssueDateFields({ filters, onChange }: FilterProps<EmployeeReportFilters>) {
  return (
    <>
      <label className={s.field}>
        <span>Issued from</span>
        <input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => onChange({ from: e.target.value })} />
      </label>
      <label className={s.field}>
        <span>Issued to</span>
        <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => onChange({ to: e.target.value })} />
      </label>
    </>
  );
}

export function OfficeReportFields({ rooms, filters, onChange }: FilterProps<OfficeReportFilters> & { rooms: DropdownOption[] }) {
  return (
    <>
      <SearchInput value={filters.q} onChange={(q) => onChange({ q })} placeholder="Search room or item…" />
      <Dropdown multiple value={filters.roomIds} onChange={(roomIds) => onChange({ roomIds })} options={rooms} placeholder="All rooms" label="Room" clearable />
      <Dropdown<RoomItemType> multiple value={filters.itemTypes} onChange={(itemTypes) => onChange({ itemTypes })} options={ROOM_ITEM_TYPES.map((t) => ({ value: t, label: ROOM_ITEM_LABEL[t] }))} placeholder="All items" label="Item" clearable />
    </>
  );
}

interface Props {
  records: EmployeeAssetRecord[];
  /** The filters on the screen: the dialog starts from them and leaves them as they are. */
  employeeFilters: EmployeeReportFilters;
  officeFilters: OfficeReportFilters;
  onClose: () => void;
}

/** Export the Assets Report: which reports, which records, Excel or PDF. */
export default function HrAssetExport({ records, employeeFilters, officeFilters, onClose }: Props) {
  const toast = useToast();
  const branding = useOrgBranding();
  const { data: office, error: officeError, refresh } = useRoomAssets();
  const [include, setInclude] = useState({ employees: true, office: true });
  const [emp, setEmp] = useState(employeeFilters);
  const [off, setOff] = useState(officeFilters);
  const [format, setFormat] = useState<'xlsx' | 'pdf'>('xlsx');
  const [busy, setBusy] = useState(false);

  const employeeSection = useMemo(() => employeeReportSection(records, emp), [records, emp]);
  const officeSection = useMemo(() => office && officeReportSection(office, off), [office, off]);

  const sections = [include.employees && employeeSection, include.office && officeSection].filter((x) => !!x);
  const total = sections.reduce((n, x) => n + x.rows.length, 0);
  const officeMissing = include.office && !officeSection;
  const officeCount = officeSection ? Number(sectionTotalRow(officeSection)?.[4] ?? 0) : 0;
  const lines = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

  const problem = !include.employees && !include.office ? 'Choose at least one report' : officeMissing ? (officeError ? 'Office assets could not be loaded' : 'Loading office assets…') : !total ? 'Nothing matches these filters' : '';

  async function download() {
    setBusy(true);
    try {
      const name = sections.length > 1 ? 'assets-report' : include.office ? 'office-assets-report' : 'employee-assets-report';
      if (format === 'xlsx') downloadXlsx(await buildAssetReportXlsx(sections, branding), `${name}-${today()}.xlsx`);
      else {
        await exportSectionsToPdf(
          'Assets Report',
          sections.map((x) => {
            const sum = sectionTotalRow(x);
            return { heading: x.title, note: x.filters, columns: [...x.headers], rows: sum ? [...x.rows, sum] : x.rows };
          }),
          `${name}-${today()}.pdf`
        );
      }
      toast.success('Report downloaded');
      onClose();
    } catch (err) {
      toast.error(errorText(err));
      setBusy(false);
    }
  }

  const reports = [
    { key: 'employees' as const, icon: <Users size={18} />, label: 'Employee Assets', text: lines(employeeSection.rows.length, 'record') },
    { key: 'office' as const, icon: <DoorOpen size={18} />, label: 'Office Assets', text: officeSection ? `${lines(officeSection.rows.length, 'line')}, total count ${officeCount}` : officeError ? 'Could not be loaded' : 'Loading…' }
  ];

  return (
    <Modal
      title="Export assets report"
      ariaLabel="Export assets report"
      size="wide"
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          <span className={s.exportNote} role="status">{problem || sections.map((x) => `${x.title}: ${x.rows.length}`).join(' · ')}</span>
          <CommonButton variant="secondary" onClick={onClose} disabled={busy}>Cancel</CommonButton>
          <CommonButton variant="primary" leadingIcon={<Download />} onClick={download} disabled={!!problem} loading={busy} loadingLabel="Preparing…">
            {format === 'xlsx' ? 'Download Excel' : 'Download PDF'}
          </CommonButton>
        </>
      }
    >
      <div className={`${s.exportBody} mx-nice-scroll`}>
        <div className={s.section}>
          <div className={s.sectionTitle}>Which reports?</div>
          <div className={s.targetRow} role="group" aria-label="Which reports">
            {reports.map((r) => (
              <button key={r.key} type="button" aria-pressed={include[r.key]} className={`${s.target} ${include[r.key] ? s.targetActive : ''}`} onClick={() => setInclude({ ...include, [r.key]: !include[r.key] })}>
                <span className={s.targetIcon} aria-hidden="true">{r.icon}</span>
                <span className={s.targetText}>
                  <span className={s.targetLabel}>{r.label}</span>
                  <span>{r.text}</span>
                </span>
                <span className={`${s.tick} ${include[r.key] ? s.tickOn : ''}`} aria-hidden="true">{include[r.key] && <Check size={13} strokeWidth={3} />}</span>
              </button>
            ))}
          </div>
        </div>

        <div className={s.section}>
          <div className={s.sectionTitle}>File type</div>
          <div className={s.radioRow} role="group" aria-label="File type">
            {([['xlsx', 'Excel', FileSpreadsheet], ['pdf', 'PDF', FileText]] as const).map(([value, label, Icon]) => (
              <button key={value} type="button" aria-pressed={format === value} className={`${s.radioBtn} ${s.formatBtn} ${format === value ? s.radioBtnActive : ''}`} onClick={() => setFormat(value)}>
                <Icon size={16} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>
        </div>

        {include.employees && (
          <div className={s.section}>
            <div className={s.sectionTitle}>
              Employee Assets filters
              {hasFilters(emp) && <CommonButton variant="link" size="sm" className={s.pushRight} onClick={() => setEmp(EMPTY_EMPLOYEE_FILTERS)}>Clear</CommonButton>}
            </div>
            <div className={`${s.exportFields} ${s.exportEmployee}`}>
              <EmployeeReportFields records={records} filters={emp} onChange={(p) => setEmp((f) => ({ ...f, ...p }))} />
              <IssueDateFields filters={emp} onChange={(p) => setEmp((f) => ({ ...f, ...p }))} />
            </div>
          </div>
        )}

        {include.office && (
          <div className={s.section}>
            <div className={s.sectionTitle}>
              Office Assets filters
              {hasFilters(off) && <CommonButton variant="link" size="sm" className={s.pushRight} onClick={() => setOff(EMPTY_OFFICE_FILTERS)}>Clear</CommonButton>}
            </div>
            {office ? (
              <div className={s.exportFields}>
                <OfficeReportFields rooms={roomOptions(office)} filters={off} onChange={(p) => setOff((f) => ({ ...f, ...p }))} />
              </div>
            ) : (
              <div className={s.notice}>
                {officeError || 'Loading office assets…'} {officeError && <CommonButton variant="link" size="sm" onClick={refresh}>Try again</CommonButton>}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
