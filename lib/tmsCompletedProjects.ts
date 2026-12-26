// Completed Projects (the Technical side's delivery record) — the pure half
// of components/TmsCompletedProjectsView.tsx: turning a TmsProjectRecord plus
// its Completion & Handover record into one display row, and the bucket /
// search / department / year filtering over those rows.
//
// Extracted from the component so the counting and filtering can be asserted
// against fixtures (tests/unit/tmsCompletedProjects.test.ts) rather than only
// eyeballed in a browser. Pure and dependency-free — no React, no database,
// no fetch — so both sides can import it.
import { TmsProjectRecord } from './types';
import { asCompletionDetails, type TmsCompletionDetails } from './tmsProjectCompletion';
import { PROJECT_DEPARTMENT_LABEL } from './projectDepartmentOptions';
import { pickedProductLabels } from './projectDepartmentProducts';

export type CompletedBucket = 'all' | 'installed' | 'warranty' | 'noRecord';

export interface CompletedRow {
  project: TmsProjectRecord;
  /** null for a project closed before the handover form existed, or never filled in. */
  completion: TmsCompletionDetails | null;
  /** YYYY-MM-DD, '' when nothing records a close at all. */
  closed: string;
  /** Calendar days kick-off → close; null when either end is unknown. */
  days: number | null;
  departments: string[];
  products: string[];
  /** "Name · Company" of the first named handover contact, '' when there is none. */
  handedTo: string;
}

export function formatCompletedDate(value: string | undefined | null): string {
  if (!value) return '—';
  const d = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/**
 * When the work actually closed. actual_close_date is the truth when set;
 * otherwise fall back to when the handover record was submitted, then to the
 * row's last update — so a project never sorts as "no date" just because the
 * close date field was left blank.
 */
export function closedOn(p: TmsProjectRecord, c: TmsCompletionDetails | null): string {
  return p.actual_close_date || c?.submittedAt?.slice(0, 10) || p.updated_at?.slice(0, 10) || '';
}

export function durationDays(p: TmsProjectRecord, closed: string): number | null {
  if (!p.start_date || !closed) return null;
  const a = new Date(`${p.start_date}T00:00:00`).getTime();
  const b = new Date(`${closed.slice(0, 10)}T00:00:00`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  return Math.round((b - a) / 86_400_000);
}

/**
 * The departments the work was actually delivered under — the handover
 * record's own list when there is one (it is what the closer ticked), else
 * the project's departments. The two can differ: a combined project may hand
 * over only part of its scope.
 */
export function departmentsOf(p: TmsProjectRecord, c: TmsCompletionDetails | null): string[] {
  if (c?.departments.length) {
    return c.departments.map((d) => (d === 'other' ? c.otherDepartment || 'Other' : PROJECT_DEPARTMENT_LABEL[d]));
  }
  return p.department_names?.length ? p.department_names : p.department_name ? [p.department_name] : [];
}

/** Every delivered product label across the handover record's departments, de-duplicated. */
export function productsOf(c: TmsCompletionDetails | null): string[] {
  if (!c) return [];
  const out: string[] = [];
  for (const d of c.departments) out.push(...pickedProductLabels(c.products[d]));
  return Array.from(new Set(out.filter(Boolean)));
}

export function toCompletedRow(project: TmsProjectRecord): CompletedRow {
  const completion = asCompletionDetails(project.completion_details);
  const closed = closedOn(project, completion);
  const contact = completion?.contacts?.find((x) => x.name.trim());
  return {
    project,
    completion,
    closed,
    days: durationDays(project, closed),
    departments: departmentsOf(project, completion),
    products: productsOf(completion),
    handedTo: contact ? [contact.name, contact.company].filter(Boolean).join(' · ') : ''
  };
}

export function inBucket(r: CompletedRow, b: CompletedBucket): boolean {
  if (b === 'installed') return !!r.completion?.installationRequired;
  if (b === 'warranty') return !!r.completion?.warranty;
  if (b === 'noRecord') return !r.completion;
  return true;
}

/** Distinct delivery departments across the rows, for the Department filter. */
export function completedDepartmentOptions(rows: CompletedRow[]): string[] {
  return Array.from(new Set(rows.flatMap((r) => r.departments))).sort();
}

/** Distinct close years, newest first, for the "Delivered in" filter. */
export function completedYearOptions(rows: CompletedRow[]): string[] {
  return Array.from(new Set(rows.map((r) => r.closed.slice(0, 4)).filter(Boolean))).sort((a, b) => b.localeCompare(a));
}

export interface CompletedFilters {
  search: string;
  departments: string[];
  years: string[];
  bucket: CompletedBucket;
}

/** Everything a row is searchable by — code, name, client, PM, handover contact, departments, products. */
function haystack(r: CompletedRow): string[] {
  return [r.project.project_code, r.project.name, r.project.client_name, r.project.project_manager_name, r.handedTo, ...r.departments, ...r.products];
}

export function filterCompletedRows(rows: CompletedRow[], f: CompletedFilters): CompletedRow[] {
  const needle = f.search.trim().toLowerCase();
  return rows
    .filter((r) => inBucket(r, f.bucket))
    .filter((r) => !f.departments.length || r.departments.some((d) => f.departments.includes(d)))
    .filter((r) => !f.years.length || f.years.includes(r.closed.slice(0, 4)))
    .filter((r) => !needle || haystack(r).some((v) => (v || '').toLowerCase().includes(needle)));
}

/** Total units serialised across every row — the one KPI that sums rather than counts. */
export function serialTotal(rows: CompletedRow[]): number {
  return rows.reduce((n, r) => n + (r.completion?.serials.length || 0), 0);
}
