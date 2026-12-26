import { QueryTypes } from 'sequelize';
import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import type { QuoteRequestSelection, QuoteRequestSummary } from '../quoteRequest';

// Quotation requests from the public /pricing page (platform_quote_requests,
// db/migrations/20261231100000-platform-quote-requests.js). They belong to no
// organization: Platform → Plans → Quotation requests lists them. Every
// request is its own row — never merged — so each one can be answered.

export const QUOTE_REQUEST_STATUSES = ['new', 'contacted', 'quoted', 'closed'] as const;
export type QuoteRequestStatus = (typeof QUOTE_REQUEST_STATUSES)[number];
export const QUOTE_REQUEST_STATUS_LABEL: Record<QuoteRequestStatus, string> = { new: 'New', contacted: 'Contacted', quoted: 'Quoted', closed: 'Closed' };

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
  selection: QuoteRequestSelection;
  summary: QuoteRequestSummary;
  ip: string;
}

async function select<T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: QueryTypes.SELECT }))) as T[];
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
    preferred_date: row.preferred_date ? String(row.preferred_date).slice(0, 10) : null
  };
}

export async function createQuoteRequest(input: NewQuoteRequest): Promise<QuoteRequestRow> {
  const [row] = await select<QuoteRequestRow>(
    `INSERT INTO platform_quote_requests
       (name, company, email, mobile, designation, city, industry, team_size, interests, preferred_date, message, plan_id, selection, summary, estimate_monthly, ip)
     VALUES (:name, :company, :email, :mobile, :designation, :city, :industry, :teamSize, CAST(:interests AS jsonb), :preferredDate, :message, :planId,
             CAST(:selection AS jsonb), CAST(:summary AS jsonb), :estimate, :ip)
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
      planId: input.selection.planId,
      selection: JSON.stringify(input.selection),
      summary: JSON.stringify(input.summary),
      estimate: input.summary.monthly ?? null,
      ip: input.ip.slice(0, 64)
    }
  );
  return normalize(row);
}

const BASE = `SELECT r.*, q.number AS quotation_number FROM platform_quote_requests r LEFT JOIN platform_quotations q ON q.id = r.quotation_id`;

export async function listQuoteRequests(): Promise<QuoteRequestRow[]> {
  try {
    return (await select<QuoteRequestRow>(`${BASE} ORDER BY r.created_at DESC LIMIT 500`)).map(normalize);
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
