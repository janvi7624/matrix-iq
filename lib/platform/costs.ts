import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { sequelize } from '../db';
import { storageBackend, storageKeyOrgId, type StorageBackend } from '../fileStorage';
import { cached } from '../memoCache';
import { getPlan } from '../plans';
import { orgMonthlyBill, readOrgBilling, type BillPlan } from './pricingShared';
import { listPlatformPlans } from './planStore';
import { runUnscoped } from '../tenant/context';
import { selectAcrossDatabases } from '../infrastructure/crossDatabase';
import type { PlatformRole } from './session';
import { getCostRates, type CostRates } from './settings';
import { listOrganizations } from './store';
import { getActivityForRange, TIME_ZONE } from './usage';

// What each organization costs us per month, and what it pays (platform panel
// /platform/costs and the organization detail "Costs" tab). Server only,
// except the pure helpers (month parsing, allocation, cost math) at the top.
//
// Sources and approximations:
//   - Database: per org, rows and SUM(pg_column_size(t.*)) over every table
//     with an organization_id column (= TENANT_TABLES that exist), except
//     file_objects (counted as file storage) and our own platform tables.
//     Heap row bytes only — indexes, dead tuples and page overhead are not
//     attributed; total database size (pg_database_size) is shown alongside.
//     A snapshot NOW, used for whichever month is selected. Cached 1 hour.
//   - File storage: DB backend → octet_length(data) from file_objects; S3 →
//     ListObjectsV2 over the bucket, keys orgs/<id>/… to that org and legacy
//     unprefixed keys to NANTA. Snapshot NOW, cached 1 hour, never throws.
//   - Email: organization_usage_daily 'emails_sent' (one per recipient, from
//     lib/email/emailService.ts) for the month. Counted from when the
//     20261207120000 migration ran; earlier sends are unknown.
//   - AI: ai_runs SUM(cost_usd), SUM(total_tokens), COUNT(*) for the month.
//   - Server bill: split by share of activity (records created + logins in the
//     month); fixed DB plan: split by share of DB bytes. With no activity /
//     bytes at all, split equally.
//   - Revenue: the plan's monthly price (Plans & pricing; lib/plans.ts as fallback) for active /
//     past-due orgs; trial, suspended and cancelled orgs → 0; quoted plans
//     (Enterprise) → 0, flagged.

const GB = 1024 ** 3;
const SNAPSHOT_TTL_MS = 60 * 60 * 1000;
const MONTHLY_TTL_MS = 5 * 60 * 1000;

/* ----------------------------- permissions ----------------------------- */

const COST_VIEWERS: PlatformRole[] = ['owner', 'admin', 'billing'];
const RATE_EDITORS: PlatformRole[] = ['owner', 'admin'];

export function canViewCosts(role: PlatformRole): boolean {
  return COST_VIEWERS.includes(role);
}

export function canEditCostRates(role: PlatformRole): boolean {
  return RATE_EDITORS.includes(role);
}

/* ---------------------------- pure helpers ---------------------------- */

export interface MonthRange {
  /** YYYY-MM */
  month: string;
  /** First IST day of the month, YYYY-MM-DD. */
  start: string;
  /** First IST day of the next month, YYYY-MM-DD (exclusive). */
  end: string;
  /** Days in the month. */
  days: number;
  /** e.g. "December 2026" */
  label: string;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The current month in India time, YYYY-MM. Pure given `now`. */
export function currentMonth(now: Date): string {
  return new Date(now.getTime() + 330 * 60 * 1000).toISOString().slice(0, 7);
}

/** 'YYYY-MM' (2020-01 … 2100-12) → its range; anything else → null. Pure. */
export function parseMonth(input: string | null | undefined): MonthRange | null {
  const m = /^(\d{4})-(\d{2})$/.exec((input || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (year < 2020 || year > 2100 || month < 1 || month > 12) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return {
    month: `${year}-${pad(month)}`,
    start: `${year}-${pad(month)}-01`,
    end: `${nextYear}-${pad(nextMonth)}-01`,
    days: new Date(Date.UTC(year, month, 0)).getUTCDate(),
    label: `${MONTH_NAMES[month - 1]} ${year}`
  };
}

/** The `count` months ending with `month`, oldest first (YYYY-MM). Pure. */
export function previousMonths(month: string, count: number): string[] {
  const r = parseMonth(month);
  if (!r) return [];
  const [y, m] = r.month.split('-').map(Number);
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

/**
 * Splits `total` across `weights` proportionally. All weights zero (or
 * negative / non-finite, treated as zero) → equal split. Sums to `total`
 * (up to float rounding). Pure.
 */
export function allocate(total: number, weights: number[]): number[] {
  if (!weights.length) return [];
  if (!(total > 0)) return weights.map(() => 0);
  const clean = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const sum = clean.reduce((n, w) => n + w, 0);
  if (sum === 0) return clean.map(() => total / clean.length);
  return clean.map((w) => (total * w) / sum);
}

/** Statuses we bill for. */
const BILLED_STATUSES = new Set(['active', 'past_due']);

/** Monthly plan revenue in INR. Trial / suspended / cancelled → 0; a quoted plan → 0 with quoted=true. Pure. */
export function planMonthlyRevenue(
  plan: string | null | undefined,
  status: string,
  /** Monthly prices from the editable plans (platform_plans); falls back to lib/plans.ts. null = quoted. */
  prices?: Map<string, number | null>
): { revenue: number; quoted: boolean } {
  if (!BILLED_STATUSES.has(status)) return { revenue: 0, quoted: false };
  if (!plan) return { revenue: 0, quoted: false };
  let price: number | null | undefined = prices?.get(plan);
  if (price === undefined) {
    const p = getPlan(plan);
    if (!p) return { revenue: 0, quoted: false };
    price = p.monthlyPrice;
  }
  if (price === null) return { revenue: 0, quoted: true };
  return { revenue: price, quoted: false };
}

/**
 * What an organization is billed per month: its plan (or custom plan) price,
 * employees above what the plan includes, and add-on features. Not billed
 * (trial / paused / cancelled) → 0; a quoted plan → 0 with quoted=true. Pure.
 */
export function orgMonthlyRevenue(
  org: { status: string; profile?: unknown; employees: number },
  plans: Map<string, BillPlan>
): { revenue: number; quoted: boolean } {
  if (!BILLED_STATUSES.has(org.status)) return { revenue: 0, quoted: false };
  const planId = (org.profile as { plan?: string } | null)?.plan;
  const { custom, addOns, lock, discount } = readOrgBilling(org.profile);
  let plan: BillPlan | null = planId ? plans.get(planId) ?? null : null;
  if (!plan && planId && !custom) {
    const p = getPlan(planId);
    if (p) plan = { price_monthly: p.monthlyPrice, included_users: p.includedUsers, extra_user_price: p.extraUserPrice, modules: p.modules };
  }
  if (!plan && !custom) return { revenue: 0, quoted: false };
  // The organization's locked prices and discount — what it is actually billed.
  const bill = orgMonthlyBill({ plan, custom, addOns, employees: org.employees, lock, discount });
  return bill.quoted ? { revenue: 0, quoted: true } : { revenue: bill.total, quoted: false };
}

export interface CostInput {
  orgId: string;
  dbBytes: number;
  storageBytes: number;
  emails: number;
  aiUsd: number;
  /** Records created + logins in the month. */
  activity: number;
  revenueInr: number;
}

export interface CostBreakdown {
  dbInr: number;
  storageInr: number;
  emailInr: number;
  aiInr: number;
  serverInr: number;
  totalInr: number;
  revenueInr: number;
  marginInr: number;
}

/** The monthly cost of each org (same order as `inputs`) plus the platform total. Pure (tested). */
export function computeCosts(inputs: CostInput[], rates: CostRates): { perOrg: CostBreakdown[]; total: CostBreakdown } {
  const serverShare = allocate(rates.serverMonthlyInr, inputs.map((i) => i.activity));
  const dbPlanShare = allocate(rates.dbPlanMonthlyInr, inputs.map((i) => i.dbBytes));
  const perOrg = inputs.map((i, idx) => {
    const dbInr = (i.dbBytes / GB) * rates.dbInrPerGbMonth + dbPlanShare[idx];
    const storageInr = (i.storageBytes / GB) * rates.storageInrPerGbMonth;
    const emailInr = (i.emails / 1000) * rates.emailInrPer1000;
    const aiInr = i.aiUsd * rates.usdToInr;
    const serverInr = serverShare[idx];
    const totalInr = dbInr + storageInr + emailInr + aiInr + serverInr;
    return { dbInr, storageInr, emailInr, aiInr, serverInr, totalInr, revenueInr: i.revenueInr, marginInr: i.revenueInr - totalInr };
  });
  const keys: (keyof CostBreakdown)[] = ['dbInr', 'storageInr', 'emailInr', 'aiInr', 'serverInr', 'totalInr', 'revenueInr', 'marginInr'];
  const total = Object.fromEntries(keys.map((k) => [k, perOrg.reduce((n, r) => n + r[k], 0)])) as unknown as CostBreakdown;
  return { perOrg, total };
}

/* ------------------------------- queries ------------------------------- */

async function select<T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: 'SELECT' }))) as T[];
}

const num = (v: unknown) => Number(v) || 0;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Tables with organization_id that are NOT tenant data rows to bill as "database". */
const DB_SCAN_EXCLUDED = new Set(['file_objects', 'organization_usage_daily', 'platform_audit_logs', 'organizations']);

export interface DbTableUsage {
  table: string;
  rows: number;
  bytes: number;
}

export interface DbUsage {
  generatedAt: string;
  totalDbBytes: number | null;
  byOrg: Record<string, { rows: number; bytes: number; tables: DbTableUsage[] }>;
  scannedTables: number;
  warnings: string[];
}

async function loadDbUsage(): Promise<DbUsage> {
  const warnings: string[] = [];
  const byOrg: DbUsage['byOrg'] = {};
  let totalDbBytes: number | null = null;
  try {
    const rows = await select<{ size: string }>('SELECT pg_database_size(current_database())::bigint AS size');
    totalDbBytes = num(rows[0]?.size);
  } catch (e) {
    warnings.push(`Total database size unavailable: ${errText(e)}`);
  }
  let tables: string[] = [];
  try {
    const rows = await select<{ table_name: string }>(
      `SELECT c.table_name FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
       WHERE c.table_schema = current_schema() AND c.column_name = 'organization_id' ORDER BY c.table_name`
    );
    tables = rows.map((r) => r.table_name).filter((t) => !DB_SCAN_EXCLUDED.has(t));
  } catch (e) {
    warnings.push(`Table list unavailable: ${errText(e)}`);
  }
  // One table at a time: each is a full scan, so don't run them all at once.
  for (const table of tables) {
    try {
      // Shared database plus every organization's dedicated one.
      const { rows, warnings: dbWarnings } = await selectAcrossDatabases<{ org: string; n: string; bytes: string }>(
        `SELECT organization_id::text AS org, COUNT(*)::bigint AS n, COALESCE(SUM(pg_column_size(t.*)), 0)::bigint AS bytes
         FROM "${table.replace(/"/g, '""')}" t GROUP BY organization_id`,
        {},
        (r) => r.org
      );
      for (const w of dbWarnings) if (!warnings.includes(w)) warnings.push(w);
      for (const r of rows) {
        const o = (byOrg[r.org] ??= { rows: 0, bytes: 0, tables: [] });
        o.rows += num(r.n);
        o.bytes += num(r.bytes);
        o.tables.push({ table, rows: num(r.n), bytes: num(r.bytes) });
      }
    } catch (e) {
      warnings.push(`${table}: ${errText(e)}`);
    }
  }
  for (const o of Object.values(byOrg)) o.tables.sort((a, b) => b.bytes - a.bytes);
  return { generatedAt: new Date().toISOString(), totalDbBytes, byOrg, scannedTables: tables.length, warnings };
}

/** Database rows/bytes per organization (cached 1 hour — it scans every tenant table). */
export function getDbUsage(): Promise<DbUsage> {
  return runUnscoped(() => cached('platform:costs:db', SNAPSHOT_TTL_MS, loadDbUsage));
}

export interface StorageUsage {
  generatedAt: string;
  backend: StorageBackend;
  status: 'ok' | 'partial' | 'unavailable';
  message: string | null;
  byOrg: Record<string, { files: number; bytes: number }>;
}

const S3_MAX_PAGES = 500; // 500 × 1,000 keys

async function loadStorageUsage(): Promise<StorageUsage> {
  const backend = storageBackend();
  const byOrg: StorageUsage['byOrg'] = {};
  const base = { generatedAt: new Date().toISOString(), backend };
  try {
    if (backend === 'database') {
      const { rows } = await selectAcrossDatabases<{ org: string; files: string; bytes: string }>(
        `SELECT organization_id::text AS org, COUNT(*)::bigint AS files, COALESCE(SUM(octet_length(data)), 0)::bigint AS bytes
         FROM file_objects GROUP BY organization_id`,
        {},
        (r) => r.org
      );
      for (const r of rows) byOrg[r.org] = { files: num(r.files), bytes: num(r.bytes) };
      return { ...base, status: 'ok', message: null, byOrg };
    }
    const bucket = process.env.AWS_S3_BUCKET || '';
    const region = process.env.AWS_S3_REGION || process.env.AWS_REGION || '';
    const accessKeyId = process.env.AWS_S3_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID || '';
    const secretAccessKey = process.env.AWS_S3_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY || '';
    if (!bucket || !region || !accessKeyId || !secretAccessKey) {
      return { ...base, status: 'unavailable', message: 'S3 is not configured.', byOrg };
    }
    const client = new S3Client({ region, credentials: { accessKeyId, secretAccessKey } });
    let token: string | undefined;
    let pages = 0;
    do {
      const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token, MaxKeys: 1000 }));
      for (const obj of page.Contents || []) {
        const org = obj.Key ? storageKeyOrgId(obj.Key) : null;
        if (!org) continue;
        const o = (byOrg[org] ??= { files: 0, bytes: 0 });
        o.files += 1;
        o.bytes += obj.Size || 0;
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
      pages += 1;
    } while (token && pages < S3_MAX_PAGES);
    return token
      ? { ...base, status: 'partial', message: `Stopped after ${S3_MAX_PAGES * 1000} objects — totals are a lower bound.`, byOrg }
      : { ...base, status: 'ok', message: null, byOrg };
  } catch (e) {
    console.error('[platform] storage usage failed', e);
    return { ...base, status: 'unavailable', message: errText(e), byOrg: {} };
  }
}

/** File storage per organization (cached 1 hour). Never throws. */
export function getStorageUsage(): Promise<StorageUsage> {
  return runUnscoped(() => cached('platform:costs:storage', SNAPSHOT_TTL_MS, loadStorageUsage));
}

const monthFrom = `(CAST(:start AS timestamp) AT TIME ZONE '${TIME_ZONE}')`;
const monthTo = `(CAST(:end AS timestamp) AT TIME ZONE '${TIME_ZONE}')`;

/** Emails sent per org in the range (organization_usage_daily). */
async function emailsByOrg(range: MonthRange, orgId?: string): Promise<{ byOrg: Record<string, number>; available: boolean }> {
  try {
    const rows = await select<{ org: string; n: string }>(
      `SELECT organization_id::text AS org, COALESCE(SUM(value), 0)::bigint AS n FROM organization_usage_daily
       WHERE metric = 'emails_sent' AND day >= CAST(:start AS date) AND day < CAST(:end AS date)${orgId ? ' AND organization_id = :orgId' : ''}
       GROUP BY organization_id`,
      { start: range.start, end: range.end, orgId }
    );
    return { byOrg: Object.fromEntries(rows.map((r) => [r.org, num(r.n)])), available: true };
  } catch (e) {
    console.warn('[platform] email usage unavailable', errText(e));
    return { byOrg: {}, available: false };
  }
}

export interface AiUsage {
  usd: number;
  tokens: number;
  calls: number;
}

async function aiByOrg(range: { start: string; end: string }, orgId?: string): Promise<{ byOrg: Record<string, AiUsage>; available: boolean }> {
  try {
    const rows = await select<{ org: string; usd: string; tokens: string; calls: string }>(
      `SELECT organization_id::text AS org, COALESCE(SUM(cost_usd), 0)::float8 AS usd,
              COALESCE(SUM(total_tokens), 0)::bigint AS tokens, COUNT(*)::bigint AS calls
       FROM ai_runs WHERE created_at >= ${monthFrom} AND created_at < ${monthTo}${orgId ? ' AND organization_id = :orgId' : ''}
       GROUP BY organization_id`,
      { start: range.start, end: range.end, orgId }
    );
    return { byOrg: Object.fromEntries(rows.map((r) => [r.org, { usd: num(r.usd), tokens: num(r.tokens), calls: num(r.calls) }])), available: true };
  } catch (e) {
    console.warn('[platform] AI usage unavailable', errText(e));
    return { byOrg: {}, available: false };
  }
}

/* ------------------------------- report ------------------------------- */

export interface OrgCostRow extends CostBreakdown {
  orgId: string;
  name: string;
  slug: string;
  status: string;
  plan: string | null;
  revenueQuoted: boolean;
  /** Active employees (users) today. */
  employees: number;
  dbRows: number;
  dbBytes: number;
  storageFiles: number;
  storageBytes: number;
  emails: number;
  aiUsd: number;
  aiTokens: number;
  aiCalls: number;
  records: number;
  logins: number;
  /** The same costs worked out with the MIN rates (the row's own fields use the MAX rates). */
  min: CostBreakdown;
}

export interface CostReport {
  month: MonthRange;
  /** MAX rates. */
  rates: CostRates;
  minRates: CostRates;
  ratesUpdatedAt: string | null;
  ratesUpdatedBy: string | null;
  rows: OrgCostRow[];
  /** Totals at the MAX rates. */
  total: CostBreakdown & { dbBytes: number; storageBytes: number; emails: number; aiUsd: number; aiTokens: number };
  /** Totals at the MIN rates. */
  totalMin: CostBreakdown;
  totalDbBytes: number | null;
  storage: Pick<StorageUsage, 'backend' | 'status' | 'message' | 'generatedAt'>;
  dbGeneratedAt: string;
  emailCounterAvailable: boolean;
  aiAvailable: boolean;
  warnings: string[];
}

interface CostInputs {
  base: (Omit<OrgCostRow, keyof CostBreakdown | 'revenueQuoted' | 'min'> & { revenue: number; revenueQuoted: boolean })[];
  totalDbBytes: number | null;
  storage: CostReport['storage'];
  dbGeneratedAt: string;
  emailCounterAvailable: boolean;
  aiAvailable: boolean;
  warnings: string[];
}

/** The usage side of the report (no rates) — cached, so a rate change applies at once. */
async function loadCostInputs(range: MonthRange): Promise<CostInputs> {
  const [orgs, db, storage, emails, ai, activity, plans] = await Promise.all([
    listOrganizations(),
    getDbUsage(),
    getStorageUsage(),
    emailsByOrg(range),
    aiByOrg(range),
    getActivityForRange(range.start, range.end),
    // Prices as edited in Plans & pricing (falls back to lib/plans.ts if unreadable).
    listPlatformPlans().catch(() => [])
  ]);
  const planMap = new Map<string, BillPlan>(plans.map((p) => [p.id, p]));
  const base = orgs.map((o) => {
    const d = db.byOrg[o.id];
    const s = storage.byOrg[o.id];
    const a = ai.byOrg[o.id];
    const act = activity.byOrg[o.id];
    const rev = orgMonthlyRevenue({ status: o.status, profile: o.profile, employees: o.user_count }, planMap);
    return {
      orgId: o.id,
      name: o.name,
      slug: o.slug,
      status: o.status,
      plan: o.profile?.plan || null,
      revenue: rev.revenue,
      revenueQuoted: rev.quoted,
      employees: o.user_count,
      dbRows: d?.rows ?? 0,
      dbBytes: d?.bytes ?? 0,
      storageFiles: s?.files ?? 0,
      storageBytes: s?.bytes ?? 0,
      emails: emails.byOrg[o.id] ?? 0,
      aiUsd: a?.usd ?? 0,
      aiTokens: a?.tokens ?? 0,
      aiCalls: a?.calls ?? 0,
      records: act?.records ?? 0,
      logins: act?.logins ?? 0
    };
  });
  return {
    base,
    totalDbBytes: db.totalDbBytes,
    storage: { backend: storage.backend, status: storage.status, message: storage.message, generatedAt: storage.generatedAt },
    dbGeneratedAt: db.generatedAt,
    emailCounterAvailable: emails.available,
    aiAvailable: ai.available,
    warnings: [...db.warnings, ...activity.warnings]
  };
}

/** Cost report for every organization for one month (usage cached; rates read fresh). */
export async function getCostReport(range: MonthRange): Promise<CostReport> {
  const [inputs, rates] = await Promise.all([
    runUnscoped(() => cached(`platform:costs:inputs:${range.month}`, MONTHLY_TTL_MS, () => loadCostInputs(range))),
    getCostRates()
  ]);
  const costInputs = inputs.base.map((b) => ({
    orgId: b.orgId,
    dbBytes: b.dbBytes,
    storageBytes: b.storageBytes,
    emails: b.emails,
    aiUsd: b.aiUsd,
    activity: b.records + b.logins,
    revenueInr: b.revenue
  }));
  // Same usage, priced twice: at the MAX rates (the row's own fields) and the MIN rates.
  const { perOrg, total } = computeCosts(costInputs, rates.rates);
  const atMin = computeCosts(costInputs, rates.minRates);
  const rows: OrgCostRow[] = inputs.base.map((b, i) => {
    const { revenue, ...rest } = b;
    void revenue;
    return { ...rest, ...perOrg[i], min: atMin.perOrg[i] };
  });
  const sum = (f: (r: OrgCostRow) => number) => rows.reduce((n, r) => n + f(r), 0);
  return {
    month: range,
    rates: rates.rates,
    minRates: rates.minRates,
    ratesUpdatedAt: rates.updatedAt,
    ratesUpdatedBy: rates.updatedBy,
    rows,
    total: {
      ...total,
      dbBytes: sum((r) => r.dbBytes),
      storageBytes: sum((r) => r.storageBytes),
      emails: sum((r) => r.emails),
      aiUsd: sum((r) => r.aiUsd),
      aiTokens: sum((r) => r.aiTokens)
    },
    totalMin: atMin.total,
    totalDbBytes: inputs.totalDbBytes,
    storage: inputs.storage,
    dbGeneratedAt: inputs.dbGeneratedAt,
    emailCounterAvailable: inputs.emailCounterAvailable,
    aiAvailable: inputs.aiAvailable,
    warnings: inputs.warnings
  };
}

export interface OrgCostHistoryPoint {
  month: string;
  emails: number;
  aiUsd: number;
  aiTokens: number;
  aiCalls: number;
}

export interface OrgCostReport {
  row: OrgCostRow;
  month: MonthRange;
  /** MAX rates. */
  rates: CostRates;
  minRates: CostRates;
  dbTables: DbTableUsage[];
  totalDbBytes: number | null;
  storage: CostReport['storage'];
  history: OrgCostHistoryPoint[];
  emailCounterAvailable: boolean;
}

/** One organization's costs for `range` plus its email / AI history for the 6 months ending there. */
export async function getOrgCostReport(orgId: string, range: MonthRange): Promise<OrgCostReport | null> {
  const report = await getCostReport(range);
  const row = report.rows.find((r) => r.orgId === orgId);
  if (!row) return null;
  const db = await getDbUsage();
  const months = previousMonths(range.month, 6).map((m) => parseMonth(m) as MonthRange);
  const history = await runUnscoped(() =>
    cached(`platform:costs:history:${orgId}:${range.month}`, MONTHLY_TTL_MS, async () =>
      Promise.all(
        months.map(async (m) => {
          const [e, a] = await Promise.all([emailsByOrg(m, orgId), aiByOrg(m, orgId)]);
          const ai = a.byOrg[orgId];
          return { month: m.month, emails: e.byOrg[orgId] ?? 0, aiUsd: ai?.usd ?? 0, aiTokens: ai?.tokens ?? 0, aiCalls: ai?.calls ?? 0 };
        })
      )
    )
  );
  return {
    row,
    month: range,
    rates: report.rates,
    minRates: report.minRates,
    dbTables: (db.byOrg[orgId]?.tables ?? []).slice(0, 15),
    totalDbBytes: report.totalDbBytes,
    storage: report.storage,
    history,
    emailCounterAvailable: report.emailCounterAvailable
  };
}
