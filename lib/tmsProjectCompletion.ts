// Project Completion & Handover record for a TMS project — what was delivered,
// installed and handed over, captured when the project is closed. Stored as
// one JSONB value on tms_projects.completion_details (see
// db/migrations/20261224120000-tms-project-completion-details.js).
//
// Closing is gated on it: the TMS PATCH route refuses status 'completed'
// unless a valid record is saved (or sent in the same request). Editing an
// already-saved record keeps the previous version in `history`, so there is
// an audit trail of who changed what and when.
//
// Departments and products reuse the Sales project picker's data
// (lib/projectDepartmentProducts.ts) — products come from the Product Manager
// catalogue, not a list kept here.
//
// Pure / dependency-free so client components can import it directly.
import { PROJECT_DEPARTMENTS, PROJECT_DEPARTMENT_LABEL, type ProjectDepartment } from './projectDepartmentOptions';
import { formatDepartmentProducts, parseDepartmentProducts, pickedProductLabels, type DepartmentProducts } from './projectDepartmentProducts';

export interface HandoverContact {
  name: string;
  phone: string;
  designation: string;
  company: string;
  email: string;
}

export interface SerialEntry {
  /** Product label the unit belongs to (a picked product, or typed). */
  product: string;
  serial: string;
}

export interface CompletionInput {
  departments: ProjectDepartment[];
  otherDepartment: string;
  products: DepartmentProducts;
  installationRequired: boolean;
  installationDate: string;
  warranty: boolean;
  warrantyTenure: string;
  contacts: HandoverContact[];
  serials: SerialEntry[];
  otherDetails: string;
  /** Uploaded file URLs (/api/uploads). */
  reports: string[];
}

export interface CompletionHistoryEntry {
  at: string;
  by: string;
  byName: string;
  /** The record as it was before this change. */
  previous: CompletionInput;
}

export interface TmsCompletionDetails extends CompletionInput {
  submittedAt: string;
  submittedBy: string;
  submittedByName: string;
  updatedAt: string;
  updatedBy: string;
  updatedByName: string;
  history: CompletionHistoryEntry[];
}

export const EMPTY_CONTACT: HandoverContact = { name: '', phone: '', designation: '', company: '', email: '' };

export function emptyCompletion(): CompletionInput {
  return {
    departments: [],
    otherDepartment: '',
    products: {},
    installationRequired: true,
    installationDate: '',
    warranty: false,
    warrantyTenure: '',
    contacts: [{ ...EMPTY_CONTACT }],
    serials: [],
    otherDetails: '',
    reports: []
  };
}

export const WARRANTY_TENURES = ['6 months', '1 year', '2 years', '3 years', '5 years'];

const MAX_CONTACTS = 10;
const MAX_SERIALS = 500;
const MAX_REPORTS = 20;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PHONE = /^\+?[0-9][0-9\s-]{6,18}[0-9]$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function isValidPhone(v: string): boolean {
  const digits = v.replace(/\D/g, '');
  return PHONE.test(v.trim()) && digits.length >= 8 && digits.length <= 15;
}

function isValidDate(v: string): boolean {
  if (!DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Field → message. Empty object = valid. Shared by the form and the API. */
export type CompletionErrors = Partial<Record<string, string>>;

export function validateCompletion(c: CompletionInput, today = new Date().toISOString().slice(0, 10)): CompletionErrors {
  const e: CompletionErrors = {};
  if (!c.departments.length) e.departments = 'Pick at least one department.';
  if (c.departments.includes('other') && !c.otherDepartment.trim()) e.otherDepartment = 'Say which department / category.';
  const anyProduct = c.departments.some((d) => pickedProductLabels(c.products[d]).length > 0);
  if (c.departments.length && !anyProduct) e.products = 'Pick at least one delivered product (or tick Other and type it).';
  for (const d of c.departments) {
    const p = c.products[d];
    if (p?.other && !p.otherText.trim()) e.products = `Type the "Other" ${PROJECT_DEPARTMENT_LABEL[d]} product, or untick Other.`;
  }
  if (c.installationRequired) {
    if (!c.installationDate) e.installationDate = 'Installation date is required.';
    else if (!isValidDate(c.installationDate)) e.installationDate = 'Enter a valid date.';
    else if (c.installationDate > today) e.installationDate = 'Installation date cannot be in the future.';
  }
  if (c.warranty && !c.warrantyTenure.trim()) e.warrantyTenure = 'Warranty tenure is required when warranty is covered.';
  if (!c.contacts.length) e.contacts = 'Add the person the project was handed over to.';
  c.contacts.forEach((p, i) => {
    if (!p.name.trim()) e[`contact.${i}.name`] = 'Name is required.';
    if (!p.phone.trim()) e[`contact.${i}.phone`] = 'Contact number is required.';
    else if (!isValidPhone(p.phone)) e[`contact.${i}.phone`] = 'Enter a valid phone number (8–15 digits).';
    if (!p.designation.trim()) e[`contact.${i}.designation`] = 'Designation / role is required.';
    if (p.email.trim() && !EMAIL.test(p.email.trim())) e[`contact.${i}.email`] = 'Enter a valid email address.';
  });
  c.serials.forEach((s, i) => {
    if (!s.serial.trim()) e[`serial.${i}`] = 'Enter the serial number or remove this row.';
  });
  const seen = new Set<string>();
  c.serials.forEach((s, i) => {
    const k = s.serial.trim().toLowerCase();
    if (!k) return;
    if (seen.has(k)) e[`serial.${i}`] = 'Duplicate serial number.';
    seen.add(k);
  });
  if (!c.reports.length) e.reports = 'Upload the project / installation / handover report.';
  return e;
}

/** Server-side: coerce untrusted JSON into a CompletionInput, then validate. */
export function parseCompletion(value: unknown): { ok: true; value: CompletionInput } | { ok: false; error: string; errors?: CompletionErrors } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'Completion details are required.' };
  const r = value as Record<string, unknown>;
  const departments = (Array.isArray(r.departments) ? r.departments : []).filter(
    (d, i, a): d is ProjectDepartment => (PROJECT_DEPARTMENTS as readonly string[]).includes(d as string) && a.indexOf(d) === i
  );
  const products = parseDepartmentProducts(r.products, departments);
  if (!products.ok) return { ok: false, error: products.error };
  const contacts = (Array.isArray(r.contacts) ? r.contacts : []).slice(0, MAX_CONTACTS).map((c) => {
    const o = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
    return { name: str(o.name, 120), phone: str(o.phone, 25), designation: str(o.designation, 120), company: str(o.company, 160), email: str(o.email, 160) };
  });
  const serials = (Array.isArray(r.serials) ? r.serials : []).slice(0, MAX_SERIALS).map((s) => {
    const o = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
    return { product: str(o.product, 200), serial: str(o.serial, 120) };
  });
  const reports = (Array.isArray(r.reports) ? r.reports : [])
    .filter((u): u is string => typeof u === 'string' && (u.startsWith('/') || /^https:\/\//.test(u)))
    .slice(0, MAX_REPORTS);
  const installationRequired = r.installationRequired !== false;
  const warranty = r.warranty === true;
  const input: CompletionInput = {
    departments,
    otherDepartment: departments.includes('other') ? str(r.otherDepartment, 120) : '',
    products: products.value,
    installationRequired,
    installationDate: installationRequired ? str(r.installationDate, 10) : '',
    warranty,
    warrantyTenure: warranty ? str(r.warrantyTenure, 60) : '',
    contacts,
    serials,
    otherDetails: str(r.otherDetails, 4000),
    reports
  };
  const errors = validateCompletion(input);
  const first = Object.values(errors)[0];
  if (first) return { ok: false, error: first, errors };
  return { ok: true, value: input };
}

/** Build the stored record; an existing record is pushed into history. */
export function buildCompletionRecord(
  input: CompletionInput,
  who: { username: string; name: string },
  existing: TmsCompletionDetails | null,
  now = new Date().toISOString()
): TmsCompletionDetails {
  if (!existing) {
    return { ...input, submittedAt: now, submittedBy: who.username, submittedByName: who.name, updatedAt: now, updatedBy: who.username, updatedByName: who.name, history: [] };
  }
  const previous = toInput(existing);
  return {
    ...input,
    submittedAt: existing.submittedAt,
    submittedBy: existing.submittedBy,
    submittedByName: existing.submittedByName,
    updatedAt: now,
    updatedBy: who.username,
    updatedByName: who.name,
    history: [...(existing.history ?? []), { at: now, by: who.username, byName: who.name, previous }].slice(-50)
  };
}

export function toInput(d: TmsCompletionDetails | CompletionInput): CompletionInput {
  return {
    departments: d.departments ?? [],
    otherDepartment: d.otherDepartment ?? '',
    products: d.products ?? {},
    installationRequired: d.installationRequired !== false,
    installationDate: d.installationDate ?? '',
    warranty: !!d.warranty,
    warrantyTenure: d.warrantyTenure ?? '',
    contacts: d.contacts?.length ? d.contacts.map((c) => ({ ...EMPTY_CONTACT, ...c })) : [{ ...EMPTY_CONTACT }],
    serials: d.serials ?? [],
    otherDetails: d.otherDetails ?? '',
    reports: d.reports ?? []
  };
}

/** A stored value is usable only if it has the core shape. */
export function asCompletionDetails(raw: unknown): TmsCompletionDetails | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as TmsCompletionDetails;
  return Array.isArray(r.departments) && typeof r.submittedAt === 'string' ? r : null;
}

/** Files on the project itself plus its handover reports, each counted once. */
export function projectFileCount(attachments: string[], completion: TmsCompletionDetails | null): number {
  return new Set([...attachments, ...(completion?.reports ?? [])]).size;
}

export function departmentSummary(c: CompletionInput): string {
  return c.departments.map((d) => (d === 'other' && c.otherDepartment ? `Other (${c.otherDepartment})` : PROJECT_DEPARTMENT_LABEL[d])).join(', ');
}

export function productSummary(c: CompletionInput): string {
  return formatDepartmentProducts(c.products);
}

/** Labels the serial-number "Product" dropdown offers. */
export function serialProductOptions(c: CompletionInput): string[] {
  return c.departments.flatMap((d) => pickedProductLabels(c.products[d]));
}
