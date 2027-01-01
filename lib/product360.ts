// Product 360 — everything in MatrixIQ that touches one product, for the
// Product Manager's product page.
//
// Linking: quotation lines added from the catalog carry the product id
// ("linked"). Everything else stores the product as text, so it is matched
// by name ("name match") — only for names long enough to be meaningful.
// Records that belong to a project the product is quoted on are pulled in
// through that project (TMS, installations, leads, marketing, tickets).

import { QueryTypes } from 'sequelize';
import { db, sequelize } from './db';
import { latestVersionsOnly } from './quotationLatestVersion';
import { configOrgId } from './tenant/configOrg';
import { LineItem } from './types';

type Match = 'linked' | 'name';

export interface P360Quote {
  quotation_id: string;
  quotation_number: string;
  status: string;
  date: string;
  client: string;
  sales_person: string;
  project_id: string | null;
  project_name: string;
  qty: number;
  rate: number;
  amount: number;
  match: Match;
  days_open: number;
}

export interface P360Row {
  id: string;
  title: string;
  sub: string;
  status: string;
  date: string;
  href: string;
  match?: Match;
  overdue?: boolean;
}

export interface Product360 {
  product: {
    id: string;
    name: string;
    sku: string;
    category: string;
    brand: string;
    description: string;
    unit: string;
    price: number;
    tax: number;
    status: string;
    image: string;
    manager: string;
    updated_at: string;
  };
  summary: {
    quoted: number;
    won: number;
    lost: number;
    pending: number;
    win_rate: number;
    quotes: number;
    units_won: number;
    avg_rate: number;
    top_clients: { client: string; amount: number }[];
    monthly: { month: string; quoted: number; won: number }[];
  };
  attention: { tone: 'warn' | 'danger' | 'info'; text: string }[];
  quotes: P360Quote[];
  projects: P360Row[];
  leads: P360Row[];
  demos: P360Row[];
  orders: P360Row[];
  deliveries: P360Row[];
  installations: P360Row[];
  tms_projects: P360Row[];
  tms_tasks: P360Row[];
  bom: P360Row[];
  procurement: P360Row[];
  marketing: P360Row[];
  tickets: P360Row[];
  price_history: { price: number; type: string; from: string; to: string }[];
  lost_reasons: { reason: string; count: number }[];
}

interface Group {
  label?: string;
  lineItems?: LineItem[];
}

const iso = (v: unknown) => (!v ? '' : v instanceof Date ? v.toISOString() : String(v));
const day = (v: unknown) => iso(v).slice(0, 10);
const daysSince = (v: unknown) => {
  const t = Date.parse(iso(v));
  return Number.isFinite(t) ? Math.floor((Date.now() - t) / 86400000) : 0;
};
const plain = <T>(rows: { get: (o: { plain: true }) => unknown }[]) => rows.map((r) => r.get({ plain: true }) as T);

/**
 * Name used for text matching: lowercased and space-collapsed, or '' when the
 * name is too short to carry any meaning at all (a single character).
 *
 * This used to require 5+ alphanumerics, which silently excluded the entire
 * robotics catalogue — T8, T11, C40, S100, W3, ATV3 and Go2 X are all model
 * codes — so a ₹1 Cr "T11 — Delivery Robot" quotation line matched no product
 * and that product's 360 read ₹0. The floor is now 2, and the protection the
 * old floor was really providing moved into textMatches: a short needle is
 * matched on a word boundary, so "t8" no longer hits "nt8" or "part812" the
 * way a bare substring test would.
 */
export function matchName(name: string): string {
  const n = name.trim().toLowerCase().replace(/\s+/g, ' ');
  return n.replace(/[^a-z0-9]/g, '').length >= 2 ? n : '';
}

/**
 * Needles with fewer alphanumerics than this are matched on a word boundary
 * rather than as a plain substring. Longer names are distinctive enough that a
 * substring hit is almost certainly the real product.
 */
const BOUNDARY_MATCH_BELOW = 5;

// Compiled once per needle. textMatches runs over every line item of every
// quotation for every product, so building the RegExp per call would be
// thousands of needless compiles.
const boundaryCache = new Map<string, RegExp>();

function boundaryRegex(needle: string): RegExp {
  let re = boundaryCache.get(needle);
  if (!re) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, (ch) => `\\${ch}`);
    re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`);
    boundaryCache.set(needle, re);
  }
  return re;
}

export function textMatches(haystack: unknown, needles: string[]): boolean {
  if (haystack == null) return false;
  const h = (typeof haystack === 'string' ? haystack : JSON.stringify(haystack)).toLowerCase().replace(/\s+/g, ' ');
  return needles.some((n) => {
    if (!n) return false;
    return n.replace(/[^a-z0-9]/g, '').length < BOUNDARY_MATCH_BELOW ? boundaryRegex(n).test(h) : h.includes(n);
  });
}

export async function getProduct360(productId: string): Promise<Product360 | null> {
  const productRow = await db.Product.findByPk(productId, { include: [{ model: db.User, as: 'manager', attributes: ['name', 'username'], required: false }] }).catch(() =>
    db.Product.findByPk(productId)
  );
  if (!productRow) return null;
  const p = productRow.get({ plain: true }) as Record<string, unknown> & { manager?: { name?: string; username?: string } };
  const name = String(p.name || '');
  const short = name.replace(/^ntra\s+/i, '');
  const needles = Array.from(new Set([matchName(name), matchName(short)].filter(Boolean)));

  // ---------------- Quotations ----------------
  const qRows = await db.Quotation.findAll({
    attributes: ['id', 'original_quotation_id', 'revision_number', 'quotation_number', 'status', 'products_json', 'client_name', 'client_company', 'project_id', 'prepared_by', 'created_at', 'status_changed_at'],
    order: [['created_at', 'DESC']]
  });
  const latest = latestVersionsOnly(plain<Record<string, unknown> & { id: string; original_quotation_id: string | null; revision_number: number }>(qRows));

  const quotes: P360Quote[] = [];
  for (const q of latest) {
    const groups = Array.isArray(q.products_json) ? (q.products_json as Group[]) : [];
    let qty = 0, amount = 0, match: Match | null = null;
    for (const g of groups) {
      for (const item of g.lineItems || []) {
        const linked = item.productId === productId;
        const named = !linked && !item.productId && textMatches(`${item.description || ''}`, needles);
        if (!linked && !named) continue;
        qty += Number(item.qty) || 0;
        amount += Number(item.amount) || 0;
        match = linked || match === 'linked' ? 'linked' : 'name';
      }
    }
    if (!match) continue;
    quotes.push({
      quotation_id: q.id,
      quotation_number: String(q.quotation_number || ''),
      status: String(q.status || ''),
      date: iso(q.created_at),
      client: [q.client_company, q.client_name].filter(Boolean).join(' — ') || '—',
      sales_person: String(q.prepared_by || ''),
      project_id: (q.project_id as string) || null,
      project_name: '',
      qty,
      rate: qty ? Math.round(amount / qty) : 0,
      amount,
      match,
      days_open: q.status === 'sent' || q.status === 'draft' ? daysSince(q.created_at) : 0
    });
  }

  // ---------------- Projects ----------------
  // Projects quoting the product, plus projects that picked it on the Sales
  // project form (projects.department_products — lib/projectDepartmentProducts.ts).
  const picked = await projectsPickingProducts([productId]);
  const projectIds = Array.from(new Set([...quotes.map((q) => q.project_id), ...(picked.get(productId) ?? [])].filter(Boolean))) as string[];
  const projRows = projectIds.length
    ? plain<Record<string, unknown>>(await db.Project.findAll({ where: { id: projectIds } as never, attributes: ['id', 'project_name', 'client_name', 'company', 'stage', 'status', 'sales_person', 'next_follow_up_date', 'approx_price', 'lost_reason', 'tms_project_id'] }))
    : [];
  const projName = new Map(projRows.map((r) => [String(r.id), String(r.project_name || r.company || r.client_name || 'Project')]));
  quotes.forEach((q) => (q.project_name = q.project_id ? projName.get(q.project_id) || '' : ''));
  const today = new Date().toISOString().slice(0, 10);
  const projects: P360Row[] = projRows.map((r) => ({
    id: String(r.id),
    title: projName.get(String(r.id)) || 'Project',
    sub: [r.company || r.client_name, r.sales_person, r.approx_price ? `≈ ₹${Number(r.approx_price).toLocaleString('en-IN')}` : ''].filter(Boolean).join(' · '),
    status: `${r.stage || ''}${r.status && r.status !== 'active' ? ` · ${r.status}` : ''}`,
    date: day(r.next_follow_up_date),
    href: `/projects/${r.id}`,
    overdue: !!r.next_follow_up_date && day(r.next_follow_up_date) < today && !['won', 'lost'].includes(String(r.status))
  }));

  // ---------------- Leads (on those projects) ----------------
  const leads: P360Row[] = projectIds.length
    ? plain<Record<string, unknown>>(await db.Lead.findAll({ where: { project_id: projectIds } as never, attributes: ['id', 'name', 'company', 'call_outcome', 'created_at', 'source'] })).map((r) => ({
        id: String(r.id),
        title: String(r.name || r.company || 'Lead'),
        sub: [r.company, r.source].filter(Boolean).join(' · '),
        status: String(r.call_outcome || 'new'),
        date: day(r.created_at),
        href: `/leads`
      }))
    : [];

  // ---------------- Demos ----------------
  const demoLines = plain<{ demo_schedule_id: string; product: string }>(await db.DemoProductLine.findAll({ attributes: ['demo_schedule_id', 'product'] }));
  const demoIdsByLine = new Set(demoLines.filter((l) => textMatches(l.product, needles)).map((l) => l.demo_schedule_id));
  const demos: P360Row[] = plain<Record<string, unknown>>(
    await db.DemoSchedule.findAll({ attributes: ['id', 'client_name', 'company', 'products_demonstrated', 'project_id', 'status', 'scheduled_at', 'outcome', 'customer_rating'], order: [['scheduled_at', 'DESC']] })
  )
    .filter((d) => demoIdsByLine.has(String(d.id)) || textMatches(d.products_demonstrated, needles) || (d.project_id && projectIds.includes(String(d.project_id))))
    .map((d) => ({
      id: String(d.id),
      title: String(d.company || d.client_name || 'Demo'),
      sub: [d.outcome, d.customer_rating ? `Rating ${d.customer_rating}/5` : ''].filter(Boolean).join(' · '),
      status: String(d.status || ''),
      date: day(d.scheduled_at),
      href: `/demo-schedule`,
      match: demoIdsByLine.has(String(d.id)) || textMatches(d.products_demonstrated, needles) ? 'name' : undefined
    }));

  // ---------------- Orders (PO register — raw table) ----------------
  const org = await configOrgId();
  const poRows = (await sequelize.query(
    `SELECT id, po_number, po_date, customer_name, item_description, line_items, order_status, po_qty FROM po_register_entries
      WHERE organization_id = :org AND deleted_at IS NULL ORDER BY po_date DESC NULLS LAST`,
    { replacements: { org }, type: QueryTypes.SELECT }
  ).catch(() => [])) as Record<string, unknown>[];
  const orders: P360Row[] = poRows
    .filter((r) => textMatches(r.item_description, needles) || textMatches(r.line_items, needles))
    .map((r) => ({ id: String(r.id), title: `PO ${r.po_number || ''}`, sub: String(r.customer_name || ''), status: String(r.order_status || ''), date: day(r.po_date), href: `/po-register`, match: 'name' as Match }));

  // ---------------- Delivery challans ----------------
  const dcItems = plain<{ delivery_challan_id: string; product: string; quantity: number }>(await db.DeliveryChallanItem.findAll({ attributes: ['delivery_challan_id', 'product', 'quantity'] })).filter((i) => textMatches(i.product, needles));
  const dcQty = new Map<string, number>();
  dcItems.forEach((i) => dcQty.set(i.delivery_challan_id, (dcQty.get(i.delivery_challan_id) || 0) + (Number(i.quantity) || 0)));
  const deliveries: P360Row[] = dcQty.size
    ? plain<Record<string, unknown>>(await db.DeliveryChallan.findAll({ where: { id: [...dcQty.keys()] } as never, attributes: ['id', 'dc_number', 'client_name', 'status', 'issued_date'] })).map((r) => ({
        id: String(r.id),
        title: `DC ${r.dc_number || ''}`,
        sub: `${r.client_name || ''} · Qty ${dcQty.get(String(r.id))}`,
        status: String(r.status || ''),
        date: day(r.issued_date),
        href: `/backoffice`,
        match: 'name' as Match
      }))
    : [];

  // ---------------- Installations (on those projects) ----------------
  const installations: P360Row[] = projectIds.length
    ? plain<Record<string, unknown>>(await db.Installation.findAll({ where: { project_id: projectIds } as never, attributes: ['id', 'project_id', 'status', 'installation_date', 'assigned_engineer'] })).map((r) => ({
        id: String(r.id),
        title: projName.get(String(r.project_id)) || 'Installation',
        sub: String(r.assigned_engineer || ''),
        status: String(r.status || ''),
        date: day(r.installation_date),
        href: `/installation`
      }))
    : [];

  // ---------------- TMS ----------------
  const tmsProjRows = plain<Record<string, unknown>>(await db.TmsProject.findAll({ attributes: ['id', 'project_code', 'name', 'client_name', 'status', 'deadline', 'progress_percent', 'sales_project_id', 'description'] })).filter(
    (t) => (t.sales_project_id && projectIds.includes(String(t.sales_project_id))) || textMatches(`${t.name || ''} ${t.description || ''}`, needles)
  );
  const tmsIds = tmsProjRows.map((t) => String(t.id));
  const tms_projects: P360Row[] = tmsProjRows.map((t) => ({
    id: String(t.id),
    title: `${t.project_code ? `${t.project_code} · ` : ''}${t.name || ''}`,
    sub: `${t.client_name || ''} · ${Number(t.progress_percent) || 0}% done`,
    status: String(t.status || ''),
    date: day(t.deadline),
    href: `/tms/projects/${t.id}`,
    overdue: !!t.deadline && day(t.deadline) < today && !['completed', 'cancelled'].includes(String(t.status)),
    match: t.sales_project_id && projectIds.includes(String(t.sales_project_id)) ? undefined : 'name'
  }));
  const tms_tasks: P360Row[] = tmsIds.length
    ? plain<Record<string, unknown>>(await db.TmsTask.findAll({ where: { project_id: tmsIds } as never, attributes: ['id', 'name', 'status', 'due_date', 'progress_percent'] })).map((t) => ({
        id: String(t.id),
        title: String(t.name || 'Task'),
        sub: `${Number(t.progress_percent) || 0}% done`,
        status: String(t.status || ''),
        date: day(t.due_date),
        href: `/tms/tasks/${t.id}`,
        overdue: !!t.due_date && day(t.due_date) < today && !['completed', 'cancelled'].includes(String(t.status))
      }))
    : [];
  const bom: P360Row[] = plain<Record<string, unknown>>(await db.TmsBomRequest.findAll({ attributes: ['id', 'bom_request_code', 'project_id', 'item_name', 'quantity', 'status', 'required_date', 'estimated_cost'] }))
    .filter((b) => tmsIds.includes(String(b.project_id)) || textMatches(b.item_name, needles))
    .map((b) => ({ id: String(b.id), title: `${b.bom_request_code || ''} · ${b.item_name || ''}`, sub: `Qty ${b.quantity || 0}${b.estimated_cost ? ` · ₹${Number(b.estimated_cost).toLocaleString('en-IN')}` : ''}`, status: String(b.status || ''), date: day(b.required_date), href: `/tms/bom-requests/${b.id}` }));
  const procurement: P360Row[] = plain<Record<string, unknown>>(await db.TmsProcurement.findAll({ attributes: ['id', 'procurement_code', 'project_id', 'item_name', 'vendor', 'quantity', 'purchase_status', 'delivery_status', 'expected_delivery_date', 'actual_delivery_date'] }))
    .filter((r) => tmsIds.includes(String(r.project_id)) || textMatches(r.item_name, needles))
    .map((r) => ({
      id: String(r.id),
      title: `${r.procurement_code || ''} · ${r.item_name || ''}`,
      sub: [r.vendor, `Qty ${r.quantity || 0}`].filter(Boolean).join(' · '),
      status: String(r.delivery_status || r.purchase_status || ''),
      date: day(r.actual_delivery_date || r.expected_delivery_date),
      href: `/tms/procurement/${r.id}`,
      overdue: !r.actual_delivery_date && !!r.expected_delivery_date && day(r.expected_delivery_date) < today
    }));

  // ---------------- Marketing ----------------
  const marketing: P360Row[] = plain<Record<string, unknown>>(await db.MarketingRequest.findAll({ attributes: ['id', 'title', 'description', 'project_id', 'status', 'needed_by_date', 'product_category'] }))
    .filter((m) => (m.project_id && projectIds.includes(String(m.project_id))) || textMatches(`${m.title || ''} ${m.description || ''}`, needles))
    .map((m) => ({ id: String(m.id), title: String(m.title || ''), sub: String(m.product_category || ''), status: String(m.status || ''), date: day(m.needed_by_date), href: `/marketing-requests/${m.id}` }));

  // ---------------- Support tickets ----------------
  const tickets: P360Row[] = plain<Record<string, unknown>>(await db.SupportTicket.findAll({ attributes: ['id', 'ticket_number', 'title', 'product', 'project_id', 'status', 'priority', 'customer_name', 'created_at'] }))
    .filter((t) => textMatches(t.product, needles) || (t.project_id && projectIds.includes(String(t.project_id))))
    .map((t) => ({ id: String(t.id), title: `${t.ticket_number || ''} · ${t.title || ''}`, sub: [t.customer_name, t.priority].filter(Boolean).join(' · '), status: String(t.status || ''), date: day(t.created_at), href: `/support/${t.id}` }));

  // ---------------- Price history ----------------
  const price_history = plain<Record<string, unknown>>(await db.ProductPricing.findAll({ where: { productId } as never, order: [['effectiveFrom', 'DESC']] })).map((r) => ({
    price: Number(r.price) || 0,
    type: String(r.priceType || ''),
    from: day(r.effectiveFrom),
    to: day(r.effectiveTo)
  }));

  // ---------------- Summary ----------------
  const sum = (s: string[]) => quotes.filter((q) => s.includes(q.status)).reduce((a, q) => a + q.amount, 0);
  const won = sum(['approved']);
  const lost = sum(['rejected']);
  const pending = sum(['draft', 'sent']);
  const decided = quotes.filter((q) => q.status === 'approved' || q.status === 'rejected').length;
  const wonCount = quotes.filter((q) => q.status === 'approved').length;
  const byClient = new Map<string, number>();
  quotes.forEach((q) => byClient.set(q.client, (byClient.get(q.client) || 0) + q.amount));
  const monthly = new Map<string, { quoted: number; won: number }>();
  for (let i = 5; i >= 0; i--) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    monthly.set(d.toISOString().slice(0, 7), { quoted: 0, won: 0 });
  }
  quotes.forEach((q) => {
    const m = monthly.get(q.date.slice(0, 7));
    if (!m) return;
    m.quoted += q.amount;
    if (q.status === 'approved') m.won += q.amount;
  });
  const qtyAll = quotes.reduce((a, q) => a + q.qty, 0);

  const lostReasonCount = new Map<string, number>();
  projRows.filter((r) => r.status === 'lost' && r.lost_reason).forEach((r) => lostReasonCount.set(String(r.lost_reason), (lostReasonCount.get(String(r.lost_reason)) || 0) + 1));

  // ---------------- Attention ----------------
  const attention: Product360['attention'] = [];
  const stale = quotes.filter((q) => q.status === 'sent' && q.days_open > 15).length;
  if (stale) attention.push({ tone: 'warn', text: `${stale} quotation${stale > 1 ? 's' : ''} pending more than 15 days` });
  const overdueTasks = tms_tasks.filter((t) => t.overdue).length;
  if (overdueTasks) attention.push({ tone: 'danger', text: `${overdueTasks} technical task${overdueTasks > 1 ? 's' : ''} overdue` });
  const overdueProc = procurement.filter((r) => r.overdue).length;
  if (overdueProc) attention.push({ tone: 'warn', text: `${overdueProc} procurement deliver${overdueProc > 1 ? 'ies' : 'y'} late` });
  const openTickets = tickets.filter((t) => !['resolved', 'closed'].includes(t.status)).length;
  if (openTickets) attention.push({ tone: 'danger', text: `${openTickets} open support ticket${openTickets > 1 ? 's' : ''}` });
  const overdueFollow = projects.filter((r) => r.overdue).length;
  if (overdueFollow) attention.push({ tone: 'warn', text: `${overdueFollow} project follow-up${overdueFollow > 1 ? 's' : ''} overdue` });
  if (daysSince(p.updatedAt) > 90) attention.push({ tone: 'info', text: `Price/details not updated for ${daysSince(p.updatedAt)} days` });
  if (decided >= 3 && wonCount / decided < 0.3) attention.push({ tone: 'danger', text: `Low win rate: ${Math.round((wonCount / decided) * 100)}%` });
  if (!quotes.length) attention.push({ tone: 'info', text: 'Not quoted yet — no quotation uses this product' });

  return {
    product: {
      id: productId,
      name,
      sku: String(p.sku || ''),
      category: String(p.category || ''),
      brand: String(p.brand || ''),
      description: String(p.description || ''),
      unit: String(p.unit || ''),
      price: Number(p.sellingPrice) || 0,
      tax: Number(p.taxPercent) || 0,
      status: String(p.status || ''),
      image: String(p.imageUrl || ''),
      manager: p.manager?.name || p.manager?.username || '',
      updated_at: iso(p.updatedAt)
    },
    summary: {
      quoted: won + lost + pending,
      won,
      lost,
      pending,
      win_rate: decided ? Math.round((wonCount / decided) * 100) : 0,
      quotes: quotes.length,
      units_won: quotes.filter((q) => q.status === 'approved').reduce((a, q) => a + q.qty, 0),
      avg_rate: qtyAll ? Math.round(quotes.reduce((a, q) => a + q.amount, 0) / qtyAll) : 0,
      top_clients: [...byClient.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([client, amount]) => ({ client, amount })),
      monthly: [...monthly.entries()].map(([month, v]) => ({ month, ...v }))
    },
    attention,
    quotes,
    projects,
    leads,
    demos,
    orders,
    deliveries,
    installations,
    tms_projects,
    tms_tasks,
    bom,
    procurement,
    marketing,
    tickets,
    price_history,
    lost_reasons: [...lostReasonCount.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count)
  };
}

/** Light per-product figures for the product cards. */
export interface ProductCardStats {
  product_id: string;
  quoted: number;
  won: number;
  pending: number;
  quotes: number;
  projects: number;
  health: 'good' | 'watch' | 'risk' | 'new';
}

/**
 * product id -> ids of the Sales projects that picked it on the project form
 * (projects.department_products, any department). Live projects of the
 * current organization only. Never throws: before the column exists (migration
 * not yet run) it simply finds nothing.
 */
export async function projectsPickingProducts(productIds: string[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (!productIds.length) return out;
  const org = await configOrgId();
  const rows = (await sequelize.query(
    `SELECT DISTINCT pr.id AS project_id, item->>'id' AS product_id
       FROM projects pr
       CROSS JOIN LATERAL jsonb_each(COALESCE(pr.department_products, '{}'::jsonb)) AS d(dept, pick)
       CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(d.pick->'products') = 'array' THEN d.pick->'products' ELSE '[]'::jsonb END) AS item
      WHERE pr.organization_id = :org AND pr.deleted_at IS NULL AND item->>'id' IN (:ids)`,
    { replacements: { org, ids: productIds }, type: QueryTypes.SELECT }
  ).catch(() => [])) as { project_id: string; product_id: string }[];
  for (const r of rows) {
    if (!out.has(r.product_id)) out.set(r.product_id, new Set());
    out.get(r.product_id)!.add(String(r.project_id));
  }
  return out;
}

export async function getProductCardStats(productIds: string[]): Promise<ProductCardStats[]> {
  const ids = new Set(productIds);
  const products = plain<{ id: string; name: string }>(await db.Product.findAll({ where: { id: productIds } as never, attributes: ['id', 'name'] }));
  const needlesById = new Map(products.map((p) => [p.id, Array.from(new Set([matchName(p.name), matchName(p.name.replace(/^ntra\s+/i, ''))].filter(Boolean)))]));
  const qRows = await db.Quotation.findAll({ attributes: ['id', 'original_quotation_id', 'revision_number', 'status', 'products_json', 'project_id'] });
  const latest = latestVersionsOnly(plain<Record<string, unknown> & { id: string; original_quotation_id: string | null; revision_number: number }>(qRows));
  const stats = new Map<string, { quoted: number; won: number; pending: number; lost: number; quotes: Set<string>; projects: Set<string>; wonN: number; decided: number }>();
  productIds.forEach((id) => stats.set(id, { quoted: 0, won: 0, pending: 0, lost: 0, quotes: new Set(), projects: new Set(), wonN: 0, decided: 0 }));
  for (const q of latest) {
    const groups = Array.isArray(q.products_json) ? (q.products_json as Group[]) : [];
    const hit = new Map<string, number>();
    for (const g of groups)
      for (const item of g.lineItems || []) {
        let pid: string | undefined = item.productId && ids.has(item.productId) ? item.productId : undefined;
        if (!pid && !item.productId) for (const [id, n] of needlesById) if (textMatches(item.description, n)) { pid = id; break; }
        if (pid) hit.set(pid, (hit.get(pid) || 0) + (Number(item.amount) || 0));
      }
    for (const [pid, amount] of hit) {
      const s = stats.get(pid)!;
      s.quoted += amount;
      s.quotes.add(q.id);
      if (q.project_id) s.projects.add(String(q.project_id));
      if (q.status === 'approved') { s.won += amount; s.wonN++; s.decided++; }
      else if (q.status === 'rejected') { s.lost += amount; s.decided++; }
      else if (q.status === 'draft' || q.status === 'sent') s.pending += amount;
    }
  }
  for (const [pid, projectIds] of await projectsPickingProducts(productIds)) {
    const s = stats.get(pid);
    if (s) projectIds.forEach((p) => s.projects.add(p));
  }
  return productIds.map((id) => {
    const s = stats.get(id)!;
    const rate = s.decided ? s.wonN / s.decided : 0;
    const health: ProductCardStats['health'] = !s.quotes.size ? 'new' : s.decided >= 2 && rate < 0.3 ? 'risk' : s.won > 0 ? 'good' : 'watch';
    return { product_id: id, quoted: s.quoted, won: s.won, pending: s.pending, quotes: s.quotes.size, projects: s.projects.size, health };
  });
}
