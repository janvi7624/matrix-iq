// HR → Asset Management: types, defaults and input validation shared by the
// API routes and the screen. Pure — no db import — so the client component
// and the unit tests can use it directly.

export const ASSET_CONDITIONS = ['new', 'old'] as const;
export type AssetCondition = (typeof ASSET_CONDITIONS)[number];
export const ASSET_CONDITION_LABEL: Record<AssetCondition, string> = { new: 'New', old: 'Old' };

// issued   with the employee now (no handover date yet)
// returned handed back by the employee (handover date set)
// replaced handed back AND a replacement / re-issue record was created for it
export const ASSET_STATUSES = ['issued', 'returned', 'replaced'] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];
export const ASSET_STATUS_LABEL: Record<AssetStatus, string> = { issued: 'Issued', returned: 'Returned', replaced: 'Replaced' };

/** The Asset Master every organization starts with (Sr. No. order). */
export const DEFAULT_ASSET_MASTER: readonly { department: string; description: string }[] = [
  { department: 'IT', description: 'Laptop' },
  { department: 'IT', description: 'Charger' },
  { department: 'IT', description: 'Mouse' },
  { department: 'IT', description: 'Keyboard' },
  { department: 'IT', description: 'PC' },
  { department: 'IT', description: 'Printer' },
  { department: 'IT', description: 'Gimbals' },
  { department: 'IT', description: 'Connector' },
  { department: 'IT', description: 'External HDD' },
  { department: 'IT', description: 'RAM' },
  { department: 'IT', description: 'Laptop Cooling Pad' },
  { department: 'IT', description: 'Digital Wireless Microphone' },
  { department: 'IT', description: '3D Laser Printer' },
  { department: 'IT', description: 'Labelling Printer' },
  { department: 'IT', description: 'Others' },
  { department: 'Admin', description: 'Table' },
  { department: 'Admin', description: 'Chair' },
  { department: 'Admin', description: 'Cabin' },
  { department: 'Admin', description: 'AC' }
];

export interface AssetMasterItem {
  id: string;
  department: string;
  description: string;
  sort_order: number;
  is_active: boolean;
}

/** An employee as the Employee ID dropdown and the auto-filled fields show them. */
export interface AssetEmployee {
  id: string;
  employee_code: string;
  name: string;
  designation: string;
  department: string;
  department_id: string | null;
  location: string;
}

export interface EmployeeAssetRecord {
  id: string;
  employee_id: string;
  employee_code: string;
  employee_name: string;
  designation: string;
  department: string;
  location: string;
  asset_master_id: string | null;
  asset_department: string;
  asset_description: string;
  brand_model: string;
  serial_no: string;
  condition: AssetCondition;
  issue_date: string;
  handover_date: string | null;
  status: AssetStatus;
  replaces_id: string | null;
  replaced_by_id: string | null;
  remarks: string;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

/** A person an admin lets handle the assets of some asset departments (IT, Admin…). */
export interface AssetHandler {
  id: string;
  user_id: string;
  user_name: string;
  username: string;
  asset_departments: string[];
}

// ---------------------------------------------------------------------------
// Validation

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuidLike(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

function isValidDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export interface AssetMasterInput {
  department: string;
  description: string;
}

export function validateAssetMasterInput(body: unknown): Result<AssetMasterInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const department = str(b.department, 60);
  const description = str(b.description, 120);
  if (!department) return { ok: false, error: 'Assets department is required' };
  if (!description) return { ok: false, error: 'Asset description is required' };
  return { ok: true, value: { department, description } };
}

/** One asset line as HR enters it (the employee's own details are looked up, never sent). */
export interface AssetItemInput {
  assetMasterId: string;
  brandModel: string;
  serialNo: string;
  condition: AssetCondition;
  issueDate: string;
  handoverDate: string | null;
  remarks: string;
}

export function validateAssetItem(body: unknown, label = 'Asset'): Result<AssetItemInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!isUuidLike(b.assetMasterId)) return { ok: false, error: `${label}: choose an asset description` };
  const condition = b.condition;
  if (condition !== 'new' && condition !== 'old') return { ok: false, error: `${label}: condition must be New or Old` };
  const issueDate = str(b.issueDate, 10);
  if (!isValidDate(issueDate)) return { ok: false, error: `${label}: issue date is required` };
  const handoverRaw = str(b.handoverDate, 10);
  if (handoverRaw && !isValidDate(handoverRaw)) return { ok: false, error: `${label}: handover date is not a valid date` };
  if (handoverRaw && handoverRaw < issueDate) return { ok: false, error: `${label}: handover date cannot be before the issue date` };
  return {
    ok: true,
    value: {
      assetMasterId: b.assetMasterId,
      brandModel: str(b.brandModel, 160),
      serialNo: str(b.serialNo, 120),
      condition,
      issueDate,
      handoverDate: handoverRaw || null,
      remarks: str(b.remarks, 2000)
    }
  };
}

/** POST body for assigning one or more assets to one employee. */
export function validateAssignInput(body: unknown): Result<{ employeeId: string; items: AssetItemInput[] }> {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!isUuidLike(b.employeeId)) return { ok: false, error: 'Choose an employee' };
  if (!Array.isArray(b.items) || b.items.length === 0) return { ok: false, error: 'Add at least one asset' };
  if (b.items.length > 50) return { ok: false, error: 'At most 50 assets at a time' };
  const items: AssetItemInput[] = [];
  for (const [i, raw] of b.items.entries()) {
    const r = validateAssetItem(raw, b.items.length > 1 ? `Asset ${i + 1}` : 'Asset');
    if (!r.ok) return r;
    items.push(r.value);
  }
  return { ok: true, value: { employeeId: b.employeeId, items } };
}

export interface HandlerInput {
  userId: string;
  assetDepartments: string[];
}

export function validateHandlerInput(body: unknown): Result<HandlerInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!isUuidLike(b.userId)) return { ok: false, error: 'Choose the person who will handle assets' };
  const seen = new Set<string>();
  const assetDepartments: string[] = [];
  for (const raw of Array.isArray(b.assetDepartments) ? b.assetDepartments : []) {
    const name = str(raw, 60);
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      assetDepartments.push(name);
    }
  }
  if (!assetDepartments.length) return { ok: false, error: 'Choose at least one asset department (e.g. IT or Admin)' };
  return { ok: true, value: { userId: b.userId, assetDepartments } };
}

/** Whether a handler of these asset departments may handle an item of `assetDepartment`. Case-insensitive. Pure. */
export function handlesAssetDepartment(assetDepartments: readonly string[], assetDepartment: string): boolean {
  const target = assetDepartment.trim().toLowerCase();
  return assetDepartments.some((d) => d.trim().toLowerCase() === target);
}

// ---------------------------------------------------------------------------
// Asset Report — one column list for the screen, Excel, PDF and CSV, so every
// format shows exactly the same thing.

/** 2026-12-16 -> 16-12-2026; '' for none. */
export function formatAssetDate(value: string | null | undefined): string {
  if (!value) return '';
  const [y, m, d] = value.slice(0, 10).split('-');
  return y && m && d ? `${d}-${m}-${y}` : value;
}

export const ASSET_REPORT_HEADERS = [
  'Sr. No.', 'Emp. ID', 'Name', 'Department Name', 'Assets Dept.', 'Assets Description',
  'Brand / Model', 'Serial No.', 'Condition', 'Issue Date', 'Handover Date', 'Status'
] as const;

export function assetReportRow(r: EmployeeAssetRecord, index: number): (string | number)[] {
  return [
    index + 1,
    r.employee_code,
    r.employee_name,
    r.department,
    r.asset_department,
    r.asset_description,
    r.brand_model,
    r.serial_no,
    ASSET_CONDITION_LABEL[r.condition] ?? r.condition,
    formatAssetDate(r.issue_date),
    formatAssetDate(r.handover_date),
    ASSET_STATUS_LABEL[r.status] ?? r.status
  ];
}
