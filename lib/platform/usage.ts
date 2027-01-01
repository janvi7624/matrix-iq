import { sequelize } from '../db';
import { cached } from '../memoCache';
import { runUnscoped } from '../tenant/context';
import { selectAcrossDatabases } from '../infrastructure/crossDatabase';
import { listOrganizations, type OrganizationRow } from './store';

// Usage & feature analytics across every organization, for the platform panel
// (/platform/analytics and the organization detail "Usage" tab). Server only.
//
// Everything is hand-written SQL inside runUnscoped (deliberate
// cross-organization reads), GROUPed BY organization_id — one statement per
// question covering every org at once, never a query per org. Results are
// cached for 5 minutes (lib/memoCache `cached`, key 'platform:…').
//
// What is measured, and its limits:
//   - Employees: users not soft-deleted and not inactive, per department
//     (departments.name, else the legacy free-text users.department).
//   - Active users: distinct users with a SUCCESSFUL login_history row in the
//     last 1 / 7 / 30 days, joined to users by username AND organization_id.
//     A user who stays signed in without logging in again counts as inactive.
//   - Feature use: per module table, rows not soft-deleted (total) and of
//     those, rows created in the last 30 days. Rows created then deleted
//     within the window are not counted.
//   - Activity per day: rows created per day (all module tables, incl. later
//     deleted ones) and successful logins per day, India time (IST).
// Tables or columns that don't exist on a database are skipped (reported in
// `warnings`), so the page works on every environment.

export const TIME_ZONE = 'Asia/Kolkata';
const USAGE_TTL_MS = 5 * 60 * 1000;

export interface ModuleDef {
  key: string;
  table: string;
  name: string;
}

/** The main module tables, each mapped to the module name a person would recognise. */
export const USAGE_MODULES: ModuleDef[] = [
  { key: 'leads', table: 'leads', name: 'Leads & CRM' },
  { key: 'quotations', table: 'quotations', name: 'Quotations' },
  { key: 'projects', table: 'projects', name: 'Projects pipeline' },
  { key: 'demos', table: 'demo_schedule', name: 'Demos' },
  { key: 'siteVisits', table: 'site_visits', name: 'Site visits' },
  { key: 'installations', table: 'installations', name: 'Installations' },
  { key: 'dailyReports', table: 'daily_reports', name: 'Daily reports' },
  { key: 'tasks', table: 'general_tasks', name: 'Tasks & planner' },
  { key: 'tmsProjects', table: 'tms_projects', name: 'TMS projects' },
  { key: 'tmsTasks', table: 'tms_tasks', name: 'Technical tasks' },
  { key: 'marketingRequests', table: 'marketing_requests', name: 'Marketing requests' },
  { key: 'reimbursements', table: 'reimbursements', name: 'Reimbursements' },
  { key: 'officeExpenses', table: 'office_operation_expenses', name: 'Office expenses' },
  { key: 'support', table: 'support_tickets', name: 'Support tickets' },
  { key: 'deliveryChallans', table: 'delivery_challans', name: 'Delivery challans' },
  { key: 'poRegister', table: 'po_register_entries', name: 'PO register' },
  { key: 'vendorAssessments', table: 'vendor_assessments', name: 'Vendor assessments' },
  { key: 'attendance', table: 'attendance_records', name: 'Attendance' },
  { key: 'leave', table: 'leave_requests', name: 'Leave requests' },
  { key: 'appreciations', table: 'employee_appreciations', name: 'Appreciations' },
  { key: 'travel', table: 'travel_schedule', name: 'Travel schedule' },
  { key: 'partners', table: 'partners', name: 'Partner portal' },
  { key: 'materials', table: 'materials', name: 'Materials library' },
  { key: 'festivalCampaigns', table: 'festival_campaigns', name: 'Festival campaigns' },
  { key: 'customModules', table: 'custom_module_records', name: 'Custom modules' },
  { key: 'ai', table: 'ai_runs', name: 'AI assistant' }
];

/* ------------------------------- types ------------------------------- */

export interface ModuleCount {
  key: string;
  name: string;
  total: number;
  last30: number;
}

export interface DayPoint {
  day: string; // YYYY-MM-DD (IST)
  logins: number;
  records: number;
}

export interface DepartmentUsage {
  name: string;
  total: number;
  active30d: number;
}

export interface EmployeeUsage {
  total: number;
  active1d: number;
  active7d: number;
  active30d: number;
  byDepartment: DepartmentUsage[];
}

export interface OrgUsage {
  orgId: string;
  name: string;
  slug: string;
  status: string;
  plan: string | null;
  employees: EmployeeUsage;
  /** Every module whose table exists, busiest first. */
  modules: ModuleCount[];
  recordsLast30: number;
  loginsLast30: number;
  /** Up to 3 module names with the most records created in 30 days. */
  topModules: string[];
  /** Module names with no records created in 30 days. */
  unusedModules: string[];
  daily: DayPoint[];
}

export interface PlatformModuleUsage extends ModuleCount {
  /** Organizations that created at least one record in 30 days. */
  orgsUsing: number;
}

export interface PlatformUsage {
  generatedAt: string;
  days: string[];
  orgs: OrgUsage[];
  totals: {
    organizations: number;
    employees: number;
    active1d: number;
    active7d: number;
    active30d: number;
    recordsLast30: number;
    loginsLast30: number;
  };
  /** Across all organizations, most used (records in 30 days) first. */
  modules: PlatformModuleUsage[];
  daily: DayPoint[];
  warnings: string[];
}

/* ---------------------------- pure helpers ---------------------------- */

const IST_OFFSET_MS = 330 * 60 * 1000;

/** YYYY-MM-DD of `date` in India time. Pure. */
export function istDay(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The last `n` IST days ending today, oldest first. Pure. */
export function lastDays(now: Date, n: number): string[] {
  const today = new Date(`${istDay(now)}T00:00:00Z`).getTime();
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i -= 1) out.push(new Date(today - i * 86_400_000).toISOString().slice(0, 10));
  return out;
}

export interface RawModuleRow { tbl: string; org: string; total: number | string; recent: number | string }
export interface RawDayRow { org: string; day: string; n: number | string }
export interface RawEmployeeRow { org: string; dept: string; total: number | string; a1: number | string; a7: number | string; a30: number | string }

export interface UsageRawData {
  orgs: Pick<OrganizationRow, 'id' | 'name' | 'slug' | 'status' | 'profile'>[];
  modules: ModuleDef[]; // the ones whose table exists
  moduleRows: RawModuleRow[];
  createdPerDay: RawDayRow[];
  loginsPerDay: RawDayRow[];
  employees: RawEmployeeRow[];
  days: string[];
  warnings: string[];
  generatedAt: string;
}

const num = (v: number | string | null | undefined) => Number(v) || 0;

/** Turns the raw GROUP BY rows into the report. Pure (tested). */
export function assembleUsage(raw: UsageRawData): PlatformUsage {
  const byTable = new Map(raw.modules.map((m) => [m.table, m]));
  const counts = new Map<string, Map<string, { total: number; recent: number }>>(); // org -> module key -> counts
  for (const r of raw.moduleRows) {
    const mod = byTable.get(r.tbl);
    if (!mod) continue;
    const perOrg = counts.get(r.org) ?? new Map();
    perOrg.set(mod.key, { total: num(r.total), recent: num(r.recent) });
    counts.set(r.org, perOrg);
  }
  const dayIndex = new Map(raw.days.map((d, i) => [d, i]));
  const series = (rows: RawDayRow[]) => {
    const out = new Map<string, number[]>();
    for (const r of rows) {
      const i = dayIndex.get(String(r.day).slice(0, 10));
      if (i === undefined) continue;
      const arr = out.get(r.org) ?? raw.days.map(() => 0);
      arr[i] += num(r.n);
      out.set(r.org, arr);
    }
    return out;
  };
  const created = series(raw.createdPerDay);
  const logins = series(raw.loginsPerDay);
  const zeros = raw.days.map(() => 0);

  const orgs: OrgUsage[] = raw.orgs.map((o) => {
    const perOrg = counts.get(o.id) ?? new Map();
    const modules = raw.modules
      .map((m) => ({ key: m.key, name: m.name, total: perOrg.get(m.key)?.total ?? 0, last30: perOrg.get(m.key)?.recent ?? 0 }))
      .sort((a, b) => b.last30 - a.last30 || b.total - a.total || a.name.localeCompare(b.name));
    const depts = raw.employees.filter((e) => e.org === o.id);
    const c = created.get(o.id) ?? zeros;
    const l = logins.get(o.id) ?? zeros;
    return {
      orgId: o.id,
      name: o.name,
      slug: o.slug,
      status: o.status,
      plan: o.profile?.plan || null,
      employees: {
        total: depts.reduce((n, d) => n + num(d.total), 0),
        active1d: depts.reduce((n, d) => n + num(d.a1), 0),
        active7d: depts.reduce((n, d) => n + num(d.a7), 0),
        active30d: depts.reduce((n, d) => n + num(d.a30), 0),
        byDepartment: depts
          .map((d) => ({ name: d.dept, total: num(d.total), active30d: num(d.a30) }))
          .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
      },
      modules,
      recordsLast30: modules.reduce((n, m) => n + m.last30, 0),
      loginsLast30: l.reduce((n, v) => n + v, 0),
      topModules: modules.filter((m) => m.last30 > 0).slice(0, 3).map((m) => m.name),
      unusedModules: modules.filter((m) => m.last30 === 0).map((m) => m.name),
      daily: raw.days.map((day, i) => ({ day, logins: l[i], records: c[i] }))
    };
  });

  const modules: PlatformModuleUsage[] = raw.modules
    .map((m) => {
      let total = 0;
      let last30 = 0;
      let orgsUsing = 0;
      for (const o of orgs) {
        const mc = o.modules.find((x) => x.key === m.key);
        total += mc?.total ?? 0;
        last30 += mc?.last30 ?? 0;
        if ((mc?.last30 ?? 0) > 0) orgsUsing += 1;
      }
      return { key: m.key, name: m.name, total, last30, orgsUsing };
    })
    .sort((a, b) => b.last30 - a.last30 || b.total - a.total || a.name.localeCompare(b.name));

  const sum = (f: (o: OrgUsage) => number) => orgs.reduce((n, o) => n + f(o), 0);
  return {
    generatedAt: raw.generatedAt,
    days: raw.days,
    orgs,
    totals: {
      organizations: orgs.length,
      employees: sum((o) => o.employees.total),
      active1d: sum((o) => o.employees.active1d),
      active7d: sum((o) => o.employees.active7d),
      active30d: sum((o) => o.employees.active30d),
      recordsLast30: sum((o) => o.recordsLast30),
      loginsLast30: sum((o) => o.loginsLast30)
    },
    modules,
    daily: raw.days.map((day, i) => ({
      day,
      logins: orgs.reduce((n, o) => n + o.daily[i].logins, 0),
      records: orgs.reduce((n, o) => n + o.daily[i].records, 0)
    })),
    warnings: raw.warnings
  };
}

/* ------------------------------ queries ------------------------------ */

async function select<T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: 'SELECT' }))) as T[];
}

/**
 * Per-organization rows (`org` column) from the shared database and every
 * organization's dedicated database (lib/infrastructure/crossDatabase.ts).
 * A dedicated database that can't be read is added to `warnings`.
 */
async function selectOrgRows<T extends { org: string }>(sql: string, replacements: Record<string, unknown> = {}, warnings?: string[]): Promise<T[]> {
  const result = await selectAcrossDatabases<T>(sql, replacements, (r) => r.org);
  if (result.warnings.length) {
    console.warn('[platform] usage:', result.warnings.join(' | '));
    warnings?.push(...result.warnings);
  }
  return result.rows;
}

export interface TableColumns {
  table: string;
  created: string | null;
  deleted: string | null;
  hasOrg: boolean;
}

/** created-at / deleted-at column names per table (some are created_at, some "createdAt"). */
export async function tableColumns(tables: string[]): Promise<Map<string, TableColumns>> {
  const rows = await select<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name IN (:tables)
       AND column_name IN ('created_at', 'createdAt', 'deleted_at', 'deletedAt', 'organization_id')`,
    { tables }
  );
  const out = new Map<string, TableColumns>();
  for (const r of rows) {
    const t = out.get(r.table_name) ?? { table: r.table_name, created: null, deleted: null, hasOrg: false };
    if (r.column_name === 'organization_id') t.hasOrg = true;
    else if (r.column_name.startsWith('created')) t.created = r.column_name;
    else t.deleted = r.column_name;
    out.set(r.table_name, t);
  }
  return out;
}

const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;

/** SQL for "IST midnight, (n-1) days ago" — the start of an n-day window ending today. */
const sinceDays = (n: number) =>
  `((date_trunc('day', NOW() AT TIME ZONE '${TIME_ZONE}') - INTERVAL '${n - 1} days') AT TIME ZONE '${TIME_ZONE}')`;
const istDate = (col: string) => `to_char((${col} AT TIME ZONE '${TIME_ZONE}')::date, 'YYYY-MM-DD')`;

/** Usable module tables: exist, have organization_id and a created-at column. */
async function usableModules(warnings: string[]): Promise<{ mod: ModuleDef; cols: TableColumns }[]> {
  const cols = await tableColumns(USAGE_MODULES.map((m) => m.table));
  const out: { mod: ModuleDef; cols: TableColumns }[] = [];
  for (const mod of USAGE_MODULES) {
    const c = cols.get(mod.table);
    if (!c) warnings.push(`${mod.name}: table ${mod.table} not found — skipped.`);
    else if (!c.hasOrg || !c.created) warnings.push(`${mod.name}: ${mod.table} has no organization_id / created-at column — skipped.`);
    else out.push({ mod, cols: c });
  }
  return out;
}

/** Records created per org per IST day, in [fromSql, toSql). One UNION ALL statement. */
async function createdPerOrgDay(tables: { cols: TableColumns }[], fromSql: string, toSql: string | null, replacements: Record<string, unknown> = {}, warnings?: string[]): Promise<RawDayRow[]> {
  if (!tables.length) return [];
  const parts = tables.map(({ cols }) => {
    const c = q(cols.created as string);
    return `SELECT organization_id::text AS org, ${istDate(c)} AS day, COUNT(*)::bigint AS n
            FROM ${q(cols.table)} WHERE ${c} >= ${fromSql}${toSql ? ` AND ${c} < ${toSql}` : ''} GROUP BY 1, 2`;
  });
  return selectOrgRows<RawDayRow>(`SELECT org, day, SUM(n)::bigint AS n FROM (${parts.join('\nUNION ALL\n')}) x GROUP BY org, day`, replacements, warnings);
}

async function loginsPerOrgDay(fromSql: string, toSql: string | null, replacements: Record<string, unknown> = {}, warnings?: string[]): Promise<RawDayRow[]> {
  return selectOrgRows<RawDayRow>(
    `SELECT organization_id::text AS org, ${istDate('"at"')} AS day, COUNT(*)::bigint AS n
     FROM login_history WHERE success = true AND "at" >= ${fromSql}${toSql ? ` AND "at" < ${toSql}` : ''}
     GROUP BY 1, 2`,
    replacements,
    warnings
  );
}

async function guard<T>(label: string, warnings: string[], fallback: T, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    console.error(`[platform] usage: ${label} failed`, error);
    warnings.push(`${label} unavailable: ${error instanceof Error ? error.message : String(error)}`);
    return fallback;
  }
}

async function loadUsage(): Promise<PlatformUsage> {
  const warnings: string[] = [];
  const now = new Date();
  const days = lastDays(now, 30);
  const [orgs, modules] = await Promise.all([listOrganizations(), guard('Module tables', warnings, [], () => usableModules(warnings))]);

  const moduleRows = await guard<RawModuleRow[]>('Feature use', warnings, [], () => {
    if (!modules.length) return Promise.resolve([]);
    const since = sinceDays(30);
    const parts = modules.map(({ cols }) => {
      const c = q(cols.created as string);
      return `SELECT ${sequelize.escape(cols.table)}::text AS tbl, organization_id::text AS org, COUNT(*)::bigint AS total,
                COUNT(*) FILTER (WHERE ${c} >= ${since})::bigint AS recent
              FROM ${q(cols.table)}${cols.deleted ? ` WHERE ${q(cols.deleted)} IS NULL` : ''} GROUP BY organization_id`;
    });
    return selectOrgRows<RawModuleRow>(parts.join('\nUNION ALL\n'), {}, warnings);
  });
  const createdPerDay = await guard('Records per day', warnings, [], () => createdPerOrgDay(modules, sinceDays(30), null, {}, warnings));
  const loginsPerDay = await guard('Logins per day', warnings, [], () => loginsPerOrgDay(sinceDays(30), null, {}, warnings));
  const employees = await guard<RawEmployeeRow[]>('Employees', warnings, [], () =>
    selectOrgRows<RawEmployeeRow>(
      `SELECT u.organization_id::text AS org,
              COALESCE(NULLIF(d.name, ''), NULLIF(u.department, ''), 'Unassigned') AS dept,
              COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE a.last_at >= NOW() - INTERVAL '1 day')::int AS a1,
              COUNT(*) FILTER (WHERE a.last_at >= NOW() - INTERVAL '7 days')::int AS a7,
              COUNT(*) FILTER (WHERE a.last_at IS NOT NULL)::int AS a30
       FROM users u
       LEFT JOIN departments d ON d.id = u."departmentId" AND d.organization_id = u.organization_id
       LEFT JOIN (
         SELECT organization_id, lower(username) AS uname, MAX("at") AS last_at
         FROM login_history
         WHERE success = true AND "at" >= NOW() - INTERVAL '30 days'
         GROUP BY 1, 2
       ) a ON a.organization_id = u.organization_id AND a.uname = lower(u.username)
       WHERE u."deletedAt" IS NULL AND u.status <> 'inactive'
       GROUP BY 1, 2`,
      {},
      warnings
    )
  );

  return assembleUsage({
    orgs,
    modules: modules.map((m) => m.mod),
    moduleRows,
    createdPerDay,
    loginsPerDay,
    employees,
    days,
    warnings,
    generatedAt: now.toISOString()
  });
}

/** Usage for every organization (cached 5 minutes). */
export function getPlatformUsage(): Promise<PlatformUsage> {
  return runUnscoped(() => cached('platform:usage', USAGE_TTL_MS, loadUsage));
}

/** Usage for one organization, or null if it isn't listed (deleted / unknown). */
export async function getOrgUsage(orgId: string): Promise<{ usage: OrgUsage; days: string[]; generatedAt: string; warnings: string[] } | null> {
  const all = await getPlatformUsage();
  const usage = all.orgs.find((o) => o.orgId === orgId);
  return usage ? { usage, days: all.days, generatedAt: all.generatedAt, warnings: all.warnings } : null;
}

export interface OrgActivity {
  records: number;
  logins: number;
}

/**
 * Records created + successful logins per org between two IST dates
 * ('YYYY-MM-DD', end exclusive) — the "share of activity" the server bill is
 * split by. Cached 5 minutes per range. Never throws (empty on failure).
 */
export function getActivityForRange(start: string, end: string): Promise<{ byOrg: Record<string, OrgActivity>; warnings: string[] }> {
  return runUnscoped(() =>
    cached(`platform:activity:${start}:${end}`, USAGE_TTL_MS, async () => {
      const warnings: string[] = [];
      const from = `(CAST(:start AS timestamp) AT TIME ZONE '${TIME_ZONE}')`;
      const to = `(CAST(:end AS timestamp) AT TIME ZONE '${TIME_ZONE}')`;
      const modules = await guard('Module tables', warnings, [], () => usableModules([]));
      const created = await guard('Records created', warnings, [], () => createdPerOrgDay(modules, from, to, { start, end }, warnings));
      const logins = await guard('Logins', warnings, [], () => loginsPerOrgDay(from, to, { start, end }, warnings));
      const byOrg: Record<string, OrgActivity> = {};
      for (const r of created) (byOrg[r.org] ??= { records: 0, logins: 0 }).records += num(r.n);
      for (const r of logins) (byOrg[r.org] ??= { records: 0, logins: 0 }).logins += num(r.n);
      return { byOrg, warnings };
    })
  );
}

/* --------------------------- usage counters --------------------------- */

/**
 * Adds `by` to today's (IST) counter for one org and metric in
 * organization_usage_daily (migration 20261207120000). Callers that must not
 * fail (the email sender) wrap this and swallow errors.
 */
export async function incrementOrgUsage(orgId: string, metric: string, by: number): Promise<void> {
  if (!orgId || !(by > 0)) return;
  await runUnscoped(() =>
    sequelize.query(
      `INSERT INTO organization_usage_daily (organization_id, day, metric, value)
       VALUES (:orgId, (NOW() AT TIME ZONE '${TIME_ZONE}')::date, :metric, :by)
       ON CONFLICT (organization_id, day, metric) DO UPDATE SET value = organization_usage_daily.value + EXCLUDED.value`,
      { replacements: { orgId, metric: metric.slice(0, 40), by: Math.floor(by) } }
    )
  );
}
