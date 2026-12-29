'use client';

import Dropdown, { DropdownOption } from './ui/Dropdown';
import s from './hrAssets.module.css';
import { ASSET_CONDITION_LABEL, type AssetCondition, type AssetEmployee, type AssetMasterItem } from '@/lib/assetShared';
import { ROOM_ASSET_DEPARTMENT } from '@/lib/assetRooms';

// Pieces shared by HR → Asset Management's list page (HrAssetsView) and its
// full-page "Assign assets" form (HrAssetAssignForm, /hr/assets/new).

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error || `Request failed (${res.status})`);
  return data as T;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

/** Today as YYYY-MM-DD in the viewer's own time zone. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const employeeLabel = (e: Pick<AssetEmployee, 'employee_code' | 'name'>) => (e.employee_code ? `${e.employee_code} — ${e.name}` : e.name);

// ---------------------------------------------------------------------------
// One asset line of a form

export interface LineForm {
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
export const newLine = (patch: Partial<LineForm> = {}): LineForm => ({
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

export const linePayload = (l: LineForm) => ({
  assetMasterId: l.assetMasterId,
  brandModel: l.brandModel,
  serialNo: l.serialNo,
  condition: l.condition,
  issueDate: l.issueDate,
  handoverDate: l.handoverDate || null,
  remarks: l.remarks
});

export function AssetLineFields({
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
  // Admin items (tables, chairs, cabins, ACs) are office assets now — assigned to rooms, not people. An old record keeps its own item.
  const options: DropdownOption[] = master.filter((m) => m.department.toLowerCase() !== ROOM_ASSET_DEPARTMENT.toLowerCase() || m.id === line.assetMasterId).map((m) => ({ value: m.id, label: m.description, group: m.department, disabled: !m.is_active && m.id !== line.assetMasterId }));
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

export function EmployeeFacts({ employee }: { employee: AssetEmployee | undefined }) {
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
