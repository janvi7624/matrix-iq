import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import type { QuoteRequestSelection, QuoteRequestSummary } from '../quoteRequest';
import { billRows, HOSTING_LABEL, type ModuleBill } from './modulePricing';
import { formatRupees, type BillingCycle } from './subscriptionPricing';

// Subscription requests (platform_quote_requests): the modules, users and
// storage somebody picked, with the price worked out on our server and kept as
// it was. They come from the public /pricing page (no organization yet), from
// an organization's own admin, or from the Platform itself. Platform →
// Subscription requests lists them; every request is its own row.
//
// A request that has been turned on for an organization IS that organization's
// subscription: status 'active', at most one per organization (the database
// enforces it), the one before it becomes 'replaced'.

/** What the Platform can set by hand. 'active' and 'replaced' only come from activating. */
export const QUOTE_REQUEST_STATUSES = ['new', 'contacted', 'quoted', 'closed'] as const;
export type QuoteRequestStatus = (typeof QUOTE_REQUEST_STATUSES)[number] | 'active' | 'replaced';
export const QUOTE_REQUEST_STATUS_LABEL: Record<QuoteRequestStatus, string> = { new: 'New', contacted: 'Contacted', quoted: 'Quoted', closed: 'Closed', active: 'Active', replaced: 'Replaced' };
export type RequestSource = 'website' | 'organization' | 'platform';

export interface QuoteRequestRow {
  id: string;
  name: string;
  company: string;
  email: string;
  mobile: string;
  designation: string;
  city: string;
  industry: string;
  team_size: string;
  interests: string[];
  preferred_date: string | null;
  message: string;
  plan_id: string;
  selection: QuoteRequestSelection;
  summary: QuoteRequestSummary;
  estimate_monthly: number | null;
  status: QuoteRequestStatus;
  quotation_id: string | null;
  quotation_number?: string | null;
  ip: string;
  created_at: string;
  updated_at: string;
  handled_by: string | null;
  handled_at: string | null;
  /* Module-based requests; null on requests for a fixed plan. */
  organization_id: string | null;
  organization_name?: string | null;
  source: RequestSource;
  module_keys: string[] | null;
  users: number | null;
  storage_gb: number | null;
  billing_cycle: BillingCycle | null;
  /** The full breakdown as it was worked out when the request was sent. */
  pricing: ModuleBill | null;
  total_amount: number | null;
  activated_at: string | null;
}

export interface NewQuoteRequest {
  name: string;
  company: string;
  email: string;
  mobile: string;
  designation: string;
  city: string;
  industry: string;
  teamSize: string;
  interests: string[];
  preferredDate: string;
  message: string;
  bill: ModuleBill;
  organizationId: string | null;
  source: RequestSource;
  ip: string;
}

async function select<T>(sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction }))) as T[];
}

/** Short text of a bill for lists and emails. Pure. */
export function summarizeBill(bill: ModuleBill): QuoteRequestSummary {
  const count = bill.modules.length + bill.admin.modules.length;
  return {
    planName: `${count} module${count === 1 ? '' : 's'}`,
    custom: true,
    rows: [['Billing', bill.cycle === 'yearly' ? 'Yearly' : 'Monthly'], ['Selected modules', [...bill.modules, ...bill.admin.modules].map((m) => m.name).join(', ')], ...(bill.hosting ? [['Database and storage', HOSTING_LABEL[bill.hosting]] as [string, string]] : []), ...billRows(bill)],
    budget: `${formatRupees(bill.monthlySubtotal)}/month`,
    monthly: bill.monthlySubtotal
  };
}

const json = (v: unknown, fallback: unknown) => {
  if (typeof v !== 'string') return v ?? fallback;
  try {
    return JSON.parse(v);
  } catch {
    return fallback;
  }
};

function normalize(row: QuoteRequestRow): QuoteRequestRow {
  return {
    ...row,
    interests: json(row.interests, []) as string[],
    selection: json(row.selection, {}) as QuoteRequestSelection,
    summary: json(row.summary, { rows: [], budget: '' }) as QuoteRequestSummary,
    estimate_monthly: row.estimate_monthly === null ? null : Number(row.estimate_monthly),
    module_keys: json(row.module_keys, null) as string[] | null,
    pricing: json(row.pricing, null) as ModuleBill | null,
    total_amount: row.total_amount === null || row.total_amount === undefined ? null : Number(row.total_amount),
    source: row.source ?? 'website',
    preferred_date: row.preferred_date ? String(row.preferred_date).slice(0, 10) : null
  };
}

/** Column values that describe a bill. */
function billColumns(bill: ModuleBill) {
  const keys = [...bill.modules, ...bill.admin.modules].map((m) => m.key);
  return {
    planId: 'modules',
    selection: JSON.stringify({ planId: 'modules', employees: bill.users.count, cycle: bill.cycle, features: keys, storageGb: bill.storage.gb } satisfies QuoteRequestSelection),
    summary: JSON.stringify(summarizeBill(bill)),
    moduleKeys: JSON.stringify(keys),
    users: bill.users.count,
    storageGb: bill.storage.gb,
    cycle: bill.cycle,
    pricing: JSON.stringify(bill),
    subtotal: bill.monthlySubtotal,
    discount: bill.yearlyDiscount,
    gst: bill.gst,
    total: bill.total
  };
}

export async function createQuoteRequest(input: NewQuoteRequest, options: { active?: boolean; by?: string; transaction?: Transaction } = {}): Promise<QuoteRequestRow> {
  const [row] = await select<QuoteRequestRow>(
    `INSERT INTO platform_quote_requests
       (name, company, email, mobile, designation, city, industry, team_size, interests, preferred_date, message, plan_id, selection, summary, ip,
        organization_id, source, module_keys, users, storage_gb, billing_cycle, pricing, monthly_subtotal, discount_amount, gst_amount, total_amount,
        status, activated_at, handled_by, handled_at)
     VALUES (:name, :company, :email, :mobile, :designation, :city, :industry, :teamSize, CAST(:interests AS jsonb), :preferredDate, :message, :planId,
             CAST(:selection AS jsonb), CAST(:summary AS jsonb), :ip,
             :organizationId, :source, CAST(:moduleKeys AS jsonb), :users, :storageGb, :cycle, CAST(:pricing AS jsonb), :subtotal, :discount, :gst, :total,
             :status, CASE WHEN :status = 'active' THEN NOW() END, :by, CASE WHEN :status = 'active' THEN NOW() END)
     RETURNING *`,
    {
      name: input.name,
      company: input.company,
      email: input.email,
      mobile: input.mobile,
      designation: input.designation,
      city: input.city,
      industry: input.industry,
      teamSize: input.teamSize,
      interests: JSON.stringify(input.interests),
      preferredDate: input.preferredDate || null,
      message: input.message,
      ...billColumns(input.bill),
      organizationId: input.organizationId,
      source: input.source,
      status: options.active ? 'active' : 'new',
      by: options.by?.slice(0, 255) ?? null,
      ip: input.ip.slice(0, 64)
    },
    options.transaction
  );
  return normalize(row);
}

const BASE = `SELECT r.*, COALESCE((to_jsonb(r)->>'monthly_subtotal')::numeric, r.estimate_monthly) AS estimate_monthly, q.number AS quotation_number, o.name AS organization_name
  FROM platform_quote_requests r
  LEFT JOIN platform_quotations q ON q.id = r.quotation_id
  LEFT JOIN organizations o ON o.id::text = to_jsonb(r)->>'organization_id'`;

export async function listQuoteRequests(): Promise<QuoteRequestRow[]> {
  try {
    return (await select<QuoteRequestRow>(`${BASE} WHERE COALESCE(to_jsonb(r)->>'source', 'website') <> 'platform' ORDER BY r.created_at DESC LIMIT 500`)).map(normalize);
  } catch (error) {
    console.warn('[quote-requests] list failed', error instanceof Error ? error.message : error);
    return [];
  }
}

export async function findQuoteRequest(id: string): Promise<QuoteRequestRow | null> {
  const [row] = await select<QuoteRequestRow>(`${BASE} WHERE r.id = :id`, { id });
  return row ? normalize(row) : null;
}

export async function countNewQuoteRequests(): Promise<number> {
  try {
    const [row] = await select<{ n: number }>(`SELECT COUNT(*)::int AS n FROM platform_quote_requests WHERE status = 'new'`);
    return row?.n ?? 0;
  } catch {
    return 0;
  }
}

export async function setQuoteRequestStatus(id: string, status: QuoteRequestStatus, by: string, quotationId?: string | null): Promise<void> {
  await runUnscoped(() =>
    sequelize.query(
    `UPDATE platform_quote_requests SET status = :status, updated_at = NOW(), handled_by = :by, handled_at = NOW(),
       quotation_id = COALESCE(:quotationId, quotation_id)
     WHERE id = :id`,
    { replacements: { id, status, by: by.slice(0, 255), quotationId: quotationId ?? null } }
    )
  );
}

/** Links a saved quotation to the request it answers. An active, replaced or closed request keeps its status. */
export async function markRequestQuoted(id: string, by: string, quotationId: string): Promise<void> {
  await select(
    `UPDATE platform_quote_requests SET status = 'quoted', updated_at = NOW(), handled_by = :by, handled_at = NOW(), quotation_id = :quotationId
      WHERE id = :id AND status IN ('new','contacted','quoted') RETURNING id`,
    { id, by: by.slice(0, 255), quotationId }
  );
}

/** The organization's subscription now: the request that was activated for it. null = still on a fixed plan. */
export async function activeSubscription(orgId: string): Promise<QuoteRequestRow | null> {
  const [row] = await select<QuoteRequestRow>(`${BASE} WHERE r.organization_id = :orgId AND r.status = 'active'`, { orgId });
  return row ? normalize(row) : null;
}

/** The organization's newest request that the Platform has not finished with yet. */
export async function openRequestOf(orgId: string): Promise<QuoteRequestRow | null> {
  const [row] = await select<QuoteRequestRow>(
    `${BASE} WHERE r.organization_id = :orgId AND r.source = 'organization' AND r.status IN ('new','contacted','quoted') ORDER BY r.created_at DESC LIMIT 1`,
    { orgId }
  );
  return row ? normalize(row) : null;
}

/** An organization sent a newer request: the open ones before it are no longer wanted. */
export async function replaceOpenRequests(orgId: string, keepId: string): Promise<void> {
  await select(
    `UPDATE platform_quote_requests SET status = 'replaced', updated_at = NOW()
      WHERE organization_id = :orgId AND source = 'organization' AND id <> :keepId AND status IN ('new','contacted','quoted') RETURNING id`,
    { orgId, keepId }
  );
}

/** Makes an existing request the organization's subscription. false when it was closed or replaced meanwhile. */
export async function markRequestActive(id: string, orgId: string, by: string, transaction: Transaction): Promise<boolean> {
  const rows = await select(
    `UPDATE platform_quote_requests SET status = 'active', organization_id = :orgId, activated_at = COALESCE(activated_at, NOW()), updated_at = NOW(), handled_by = :by, handled_at = NOW()
      WHERE id = :id AND pricing IS NOT NULL AND (status IN ('new','contacted','quoted') OR (status = 'active' AND organization_id = :orgId)) RETURNING id`,
    { id, orgId, by: by.slice(0, 255) },
    transaction
  );
  return rows.length > 0;
}

/** Ends the organization's subscription before another takes its place. */
export async function endActiveSubscription(orgId: string, exceptId: string | null, transaction: Transaction): Promise<void> {
  await select(
    `UPDATE platform_quote_requests SET status = 'replaced', updated_at = NOW()
      WHERE organization_id = :orgId AND status = 'active' AND (CAST(:exceptId AS uuid) IS NULL OR id <> CAST(:exceptId AS uuid)) RETURNING id`,
    { orgId, exceptId },
    transaction
  );
}

/** The organization made from this request could not be set up: the request is open again. */
export async function releaseRequest(id: string, orgId: string): Promise<void> {
  await select(
    `UPDATE platform_quote_requests SET status = 'contacted', organization_id = NULL, activated_at = NULL, updated_at = NOW()
      WHERE id = :id AND organization_id = :orgId AND status = 'active' RETURNING id`,
    { id, orgId }
  );
}
