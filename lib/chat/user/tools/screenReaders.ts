import { NextRequest } from 'next/server';
import { prepareFreeText } from '../../../ai/chat/redact';
import type { ChatScreenKey } from '../../screens';
import { asViewerContext } from '../chatViewer';
import { istDay, type ToolContext } from './types';

// How look_up reads each screen: it calls that screen's OWN list route, in
// this process, with the person's own session cookie. So a person gets exactly
// the rows the screen gives them, and a rule changed on the screen changes
// here too. `fields` is an allowlist: anything not named is never sent to the
// AI. Never add phones, emails, addresses, GST, PAN or bank details, cost
// price, payment references, passwords, files or links.

export type Row = Record<string, unknown>;
type Value = string | number | boolean | null;
type Field = (row: Row) => Value;
type Handler = (request: NextRequest) => Promise<Response>;

export interface LookUpInput {
  query?: string;
  from?: string;
  to?: string;
}
export interface ScreenRows {
  rows: Row[];
  /** The days covered, when the screen always shows one period. */
  period?: { from: string; to: string };
}
interface Reader {
  load(ctx: ToolContext, input: LookUpInput): Promise<ScreenRows>;
  fields: Record<string, Field>;
  /** Names of `fields` with a special meaning. */
  date?: string;
  status?: string;
  sum?: readonly string[];
}

/** The route said no (401/403), or the session cannot be used. */
export class ScreenRefused extends Error {}
/** The screen has nothing set up for this person, e.g. daily reports without a department. */
export class ScreenNotSetUp extends Error {}

async function call(ctx: ToolContext, handler: Handler, path: string, params: Record<string, string | undefined> = {}): Promise<unknown> {
  const url = new URL(path, 'http://chat.internal');
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  const response = await handler(new NextRequest(url, { headers: { cookie: ctx.session?.cookie ?? '' } }));
  if (response.status === 401 || response.status === 403) throw new ScreenRefused();
  if (response.status === 404 || response.status === 409) throw new ScreenNotSetUp();
  if (!response.ok) throw new Error(`screen answered ${response.status}`);
  return response.json();
}
const listOf = (body: unknown, key?: string): Row[] => {
  const v = key ? (body as Row | null)?.[key] : body;
  if (!Array.isArray(v)) throw new Error('unexpected screen answer');
  return v as Row[];
};

const text = (key: string, max = 160): Field => (r) => prepareFreeText(String(r[key] ?? ''), max) || null;
const num = (key: string): Field => (r) => (r[key] === null || r[key] === undefined || r[key] === '' || !Number.isFinite(Number(r[key])) ? null : Number(r[key]));
const flag = (key: string): Field => (r) => !!r[key];
/** A date stays as it is; a timestamp becomes its day in India. */
const day = (key: string): Field => (r) => {
  const v = String(r[key] ?? '');
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : istDay(v);
};
/** A list of names, or of objects with the named property. */
const names = (key: string, prop?: string): Field => (r) =>
  prepareFreeText(((r[key] as unknown[] | null) ?? []).map((v) => String((prop ? (v as Row)?.[prop] : v) ?? '')).filter(Boolean).slice(0, 12).join(', '), 300) || null;

/** First month to last month, as [year, month]. At most 12, the latest ones. */
export function monthsBetween(from: string, to: string): [number, number][] {
  const index = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
  const last = index(to);
  const out: [number, number][] = [];
  for (let i = Math.max(index(from), last - 11); i <= last; i++) out.push([Math.floor(i / 12), (i % 12) + 1]);
  return out;
}
/** For screens that show one month: the asked range, else this month. */
function monthRange(ctx: ToolContext, input: LookUpInput) {
  const to = input.to ?? (input.from && input.from > ctx.today ? input.from : ctx.today);
  const from = input.from ?? `${to.slice(0, 7)}-01`;
  const months = monthsBetween(from, to);
  const first = months.length ? `${months[0][0]}-${String(months[0][1]).padStart(2, '0')}-01` : from;
  return { months, period: { from: first > from ? first : from, to } };
}

export const SCREEN_READERS: Record<ChatScreenKey, Reader> = {
  quotations: {
    load: async (ctx, i) => ({ rows: listOf(await call(ctx, (await import('@/app/api/quotations/mine/route')).GET, '/api/quotations/mine', { dateFrom: i.from, dateTo: i.to })) }),
    fields: { number: text('quotation_number'), date: day('created_at'), client: text('client_name'), company: text('client_company'), products: text('products_summary', 200), total: num('total'), status: text('status'), preparedBy: text('prepared_by'), validForDays: num('validity_days'), revision: num('revision_number'), partner: text('partner_name') },
    date: 'date', status: 'status', sum: ['total']
  },
  demos: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/demo-schedule/route')).GET, '/api/demo-schedule')) }),
    fields: { date: day('scheduled_at'), client: text('client_name'), company: text('company'), location: text('location'), mode: text('mode'), products: names('products_demonstrated'), priority: text('priority'), technicalPerson: text('assigned_technical_person'), requestedBy: text('created_by_name'), status: text('status'), outcome: text('outcome'), nextFollowUp: day('next_follow_up_date'), notes: text('notes', 300) },
    date: 'date', status: 'status'
  },
  site_visits: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/site-visits/route')).GET, '/api/site-visits')) }),
    fields: { date: day('visit_date'), company: text('company_name'), contact: text('contact_person'), location: text('location'), purpose: text('purpose'), products: names('products_interested'), salesTeam: names('team_sales'), technicalTeam: names('team_technical'), stage: text('stage'), status: text('status'), reminder: day('reminder_date'), actionPlan: text('action_plan', 300), remarks: text('remarks', 300) },
    date: 'date', status: 'status'
  },
  clients: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/clients/route')).GET, '/api/clients'), 'clients') }),
    fields: { client: text('displayName'), type: text('type'), projects: num('projectCount'), leads: num('leadCount'), owners: names('owners', 'name'), since: day('createdAt'), updated: day('updatedAt') },
    date: 'since', status: 'type'
  },
  sales_billing: {
    load: async (ctx, i) => ({ rows: listOf(await call(ctx, (await import('@/app/api/billing/route')).GET, '/api/billing', { from: i.from, to: i.to }), 'rows') }),
    fields: { closedOn: day('closedOn'), deal: text('label'), client: text('clientName'), company: text('company'), approxValue: num('approxPrice'), quotedValue: num('quotedValue'), quotation: text('quotationNumber'), poValue: num('poValue'), poNumber: text('poNumber') },
    date: 'closedOn', sum: ['quotedValue', 'poValue']
  },
  targets: {
    load: async (ctx) => {
      const body = (await call(ctx, (await import('@/app/api/targets/route')).GET, '/api/targets')) as Row;
      return { rows: listOf(body, 'employees'), period: { from: String(body.periodStart).slice(0, 10), to: String(body.periodEnd).slice(0, 10) } };
    },
    fields: { person: text('name'), designation: text('designation'), target: num('targetAmount'), achieved: num('achievedAmount'), achievedPercent: num('achievementPercent'), status: text('status') },
    status: 'status', sum: ['target', 'achieved']
  },
  vendors: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/vendor-assessments/route')).GET, '/api/vendor-assessments'), 'rows') }),
    fields: { company: text('company_name'), purpose: text('business_purpose', 200), categories: names('categories'), relation: text('relation_type'), collaborationDate: day('collaboration_date'), agreementPeriod: text('agreement_period'), waitingFor: text('approval_stage'), status: text('status'), initiatedBy: names('initiated_by_names'), added: day('created_at') },
    date: 'added', status: 'status'
  },
  prospects: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/acquisition/prospects/route')).GET, '/api/acquisition/prospects'), 'prospects') }),
    fields: { company: text('company_name'), industry: text('industry'), city: text('city'), country: text('country'), size: text('company_size'), status: text('status'), score: num('score_value'), scoreBand: text('score_band'), sample: flag('is_sample'), addedBy: text('created_by_name'), added: day('created_at') },
    date: 'added', status: 'status'
  },
  interior_designs: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/interior/designs/route')).GET, '/api/interior/designs'), 'designs') }),
    fields: { design: text('name'), project: text('project_name'), client: text('client_name'), status: text('status'), version: num('current_version'), total: num('grand_total'), by: text('created_by_name'), updated: day('updated_at') },
    date: 'updated', status: 'status', sum: ['total']
  },
  my_products: {
    load: async (ctx) => {
      const body = (await call(ctx, (await import('@/app/api/product-manager/route')).GET, '/api/product-manager')) as Row;
      const seen = new Set<unknown>();
      return { rows: [...listOf(body, 'products'), ...listOf(body, 'teamProducts')].filter((r) => !seen.has(r.id) && seen.add(r.id)) };
    },
    fields: { name: text('name'), sku: text('sku'), category: text('category'), brand: text('brand'), manager: text('manager_name'), sellingPrice: num('sellingPrice'), taxPercent: num('taxPercent'), status: text('status'), updated: day('updated_at') },
    date: 'updated', status: 'status'
  },
  product_managers: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/admin/product-managers/route')).GET, '/api/admin/product-managers')) }),
    fields: { person: text('pm_name'), products: num('product_count'), pendingValue: num('pending_value'), wonValue: num('won_value'), lostValue: num('lost_value') },
    sum: ['pendingValue', 'wonValue', 'lostValue']
  },
  interior_catalogue: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/interior/catalogue/route')).GET, '/api/interior/catalogue'), 'items') }),
    fields: { code: text('code'), name: text('name'), variant: text('variant_label'), type: text('item_type'), category: text('category'), brand: text('brand'), unit: text('unit'), rate: num('rate'), status: text('status'), updated: day('updated_at') },
    date: 'updated', status: 'status'
  },
  products: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/products/route')).GET, '/api/products')) }),
    fields: { name: text('name'), sku: text('sku'), category: text('category'), brand: text('brand'), description: text('description', 200), unit: text('unit'), sellingPrice: num('sellingPrice'), taxPercent: num('taxPercent'), hsnSac: text('hsnSac'), status: text('status') },
    status: 'status'
  },
  marketing_requests: {
    // The store, not the route: opening the screen also completes requests that
    // were left waiting, and a question must not change anything. Same scope rule.
    load: async (ctx) => {
      const [{ marketingRequestStore }, { isMarketingManager }, { isDraftAdminRole }] = await Promise.all([import('../../../marketingRequestStore'), import('../../../permissions'), import('../../../entryDraft')]);
      const viewer = asViewerContext(ctx.viewer);
      const rows = await marketingRequestStore.list(viewer.username, await isMarketingManager(viewer), { includeDrafts: isDraftAdminRole(viewer.role) ? 'all' : 'own' });
      return { rows: rows as unknown as Row[] };
    },
    fields: { title: text('title'), type: text('request_type'), productCategory: text('product_category'), description: text('description', 300), priority: text('priority'), neededBy: day('needed_by_date'), status: text('status'), requestedBy: text('creator_name'), assignedTo: text('assigned_to_name'), partner: text('partner_company'), created: day('created_at') },
    date: 'created', status: 'status'
  },
  materials: {
    load: async (ctx, i) => {
      const { GET } = await import('@/app/api/materials/route');
      const documents = (body: unknown) => listOf(body, 'categories').flatMap((c) => listOf(c, 'products').flatMap((p) => listOf(p, 'documents')));
      if (i.query) return { rows: documents(await call(ctx, GET, '/api/materials', { search: i.query })) };
      const { MATERIAL_CATEGORIES } = await import('../../../materialCategories');
      const all: Row[] = [];
      for (const category of MATERIAL_CATEGORIES) all.push(...documents(await call(ctx, GET, '/api/materials', { category })));
      return { rows: all };
    },
    fields: { title: text('title'), product: text('product'), category: text('category'), description: text('description', 200), kind: text('fileKind'), updated: day('updatedAt') },
    date: 'updated', status: 'category'
  },
  po_register: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/po-register/route')).GET, '/api/po-register'), 'rows') }),
    fields: { poNumber: text('po_number'), poDate: day('po_date'), customer: text('customer_name'), item: text('item_description', 200), quantity: num('po_qty'), unit: text('unit'), unitRate: num('unit_rate'), dueDate: day('delivery_date'), dispatchedOn: day('dispatch_date'), dispatchedQuantity: num('dispatch_qty'), invoiceNumber: text('invoice_number'), status: text('order_status'), paymentTerms: text('payment_terms'), remarks: text('remarks', 300) },
    date: 'poDate', status: 'status'
  },
  delivery_challans: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/delivery-challans/route')).GET, '/api/delivery-challans')) }),
    fields: { number: text('dc_number'), issuedOn: day('issued_date'), client: text('client_name'), project: (r) => text('project_name')(r) ?? text('custom_project_name')(r), items: (r) => (Array.isArray(r.items) ? r.items.length : null), returnBy: day('expected_return_date'), engineer: text('assigned_engineer'), issuedBy: text('issued_by'), status: text('status') },
    date: 'issuedOn', status: 'status'
  },
  tms_projects: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/tms/projects/route')).GET, '/api/tms/projects')) }),
    fields: { code: text('project_code'), name: text('name'), client: text('client_name'), departments: names('department_names'), manager: text('project_manager_name'), team: names('team_member_names'), start: day('start_date'), deadline: day('deadline'), estimatedClose: day('estimated_close_date'), closed: day('actual_close_date'), progressPercent: num('progress_percent'), priority: text('priority'), status: text('status'), salesPerson: text('sales_person_name'), remarks: text('remarks', 300) },
    date: 'deadline', status: 'status'
  },
  bom_requests: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/tms/bom-requests/route')).GET, '/api/tms/bom-requests')) }),
    fields: { code: text('bom_request_code'), project: text('project_name'), item: text('item_name'), partNumber: text('part_number'), quantity: num('quantity'), brand: text('preferred_brand'), estimatedCost: num('estimated_cost'), requestedBy: text('requested_by_name'), requestedOn: day('request_date'), requiredBy: day('required_date'), status: text('status'), rejectionReason: text('rejection_reason'), remarks: text('remarks', 300) },
    date: 'requestedOn', status: 'status', sum: ['estimatedCost']
  },
  procurement: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/tms/procurement/route')).GET, '/api/tms/procurement')) }),
    fields: { code: text('procurement_code'), project: text('project_name'), item: text('item_name'), quantity: num('quantity'), vendor: text('vendor'), estimatedCost: num('estimated_cost'), finalCost: num('final_cost'), requestedOn: day('request_date'), requiredBy: day('required_date'), expectedDelivery: day('expected_delivery_date'), deliveredOn: day('actual_delivery_date'), purchaseStatus: text('purchase_status'), deliveryStatus: text('delivery_status'), paymentStatus: text('payment_status'), remarks: text('remarks', 300) },
    date: 'requestedOn', status: 'purchaseStatus', sum: ['estimatedCost', 'finalCost']
  },
  sold_projects: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/tms/my-sales-projects/route')).GET, '/api/tms/my-sales-projects'), 'projects') }),
    fields: { code: text('project_code'), name: text('name'), client: text('client_name'), departments: names('department_names'), manager: text('project_manager_name'), start: day('start_date'), deadline: day('deadline'), closed: day('actual_close_date'), progressPercent: num('progress_percent'), status: text('status'), salesPerson: text('sales_person_name') },
    date: 'deadline', status: 'status'
  },
  completed_projects: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/tms/completed-projects/route')).GET, '/api/tms/completed-projects'), 'projects') }),
    fields: { code: text('project_code'), name: text('name'), client: text('client_name'), departments: names('department_names'), manager: text('project_manager_name'), start: day('start_date'), deadline: day('deadline'), closed: day('actual_close_date'), progressPercent: num('progress_percent'), status: text('status'), salesPerson: text('sales_person_name') },
    date: 'closed', status: 'status'
  },
  partners: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/partners/route')).GET, '/api/partners'), 'partners') }),
    fields: { code: text('partner_code'), company: text('company_name'), contact: text('contact_person'), city: text('city'), state: text('state'), territory: names('territory'), products: names('product_categories'), manager: text('relationship_manager_name'), waitingFor: text('approval_stage'), status: text('status'), joined: day('onboarded_at'), added: day('created_at') },
    date: 'added', status: 'status'
  },
  partner_quotes: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/quotation-requests/route')).GET, '/api/quotation-requests')) }),
    fields: { partner: text('partner_company'), project: text('project_label'), requirements: text('requirements', 300), products: text('products'), quantity: text('quantity_note'), neededBy: day('needed_by'), urgency: text('urgency'), quotation: text('quotation_number'), status: text('status'), created: day('created_at') },
    date: 'created', status: 'status'
  },
  support_tickets: {
    load: async (ctx) => {
      const { GET } = await import('@/app/api/support/tickets/route');
      const [open, closed] = await Promise.all(['open', 'closed'].map((queue) => call(ctx, GET, '/api/support/tickets', { queue })));
      return { rows: [...listOf(open, 'tickets'), ...listOf(closed, 'tickets')] };
    },
    fields: { number: text('ticket_number'), title: text('title'), description: text('description', 300), category: text('category'), product: text('product'), customer: text('customer_name'), partner: text('partner_name'), location: text('location'), priority: text('priority'), assignedTo: text('assignee_name'), status: text('status'), created: day('created_at'), resolveBy: day('resolution_due_at'), resolution: text('resolution_summary', 300) },
    date: 'created', status: 'status'
  },
  employees: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/hr/employees/route')).GET, '/api/hr/employees')) }),
    fields: { name: text('name'), employeeId: text('employeeId'), designation: text('designation'), department: text('department'), role: text('role') },
    status: 'department'
  },
  my_daily_reports: {
    load: async (ctx, i) => {
      const { months, period } = monthRange(ctx, i);
      const { GET } = await import('@/app/api/daily-reports/me/route');
      const rows: Row[] = [];
      for (const [year, month] of months) {
        // The last day of the month (the screen clamps a future day to today).
        const date = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
        rows.push(...listOf(await call(ctx, GET, '/api/daily-reports/me', { date: date > ctx.today ? ctx.today : date }), 'history'));
      }
      return { rows, period };
    },
    fields: { date: day('report_date'), status: text('submission_status'), late: flag('is_late'), leave: text('leave_status'), warning: text('warning_status') },
    date: 'date', status: 'status'
  },
  team_daily_reports: {
    load: async (ctx, i) => {
      const date = i.to ?? i.from ?? ctx.today;
      return { rows: listOf(await call(ctx, (await import('@/app/api/daily-reports/team/route')).GET, '/api/daily-reports/team', { date }), 'rows'), period: { from: date, to: date } };
    },
    fields: { person: text('employee_name'), department: text('department_name'), date: day('report_date'), status: text('submission_status'), late: flag('is_late'), leave: text('leave_status'), entries: num('entry_count') },
    status: 'status'
  },
  travel: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/travel-schedule/route')).GET, '/api/travel-schedule')) }),
    fields: { code: text('request_code'), from: text('origin'), to: text('destination'), start: day('start_date'), end: day('end_date'), purpose: text('purpose'), mode: text('mode_of_travel'), client: text('linked_client'), project: text('project_name'), companions: names('companion_names'), estimatedCost: num('estimated_cost'), actualCost: num('actual_cost'), status: text('status') },
    date: 'start', status: 'status', sum: ['estimatedCost', 'actualCost']
  },
  reimbursements: {
    load: async (ctx, i) => {
      const { months, period } = monthRange(ctx, i);
      const { GET } = await import('@/app/api/reimbursement/route');
      const rows: Row[] = [];
      for (const [year, month] of months) rows.push(...listOf(await call(ctx, GET, '/api/reimbursement', { year: String(year), month: String(month) }), 'records'));
      return { rows, period };
    },
    fields: { date: day('date'), description: text('description', 300), from: text('from_location'), to: text('to_location'), kilometres: num('kilometers'), amount: num('amount'), paidBy: text('mode_of_payment'), with: names('employee_names') },
    date: 'date', sum: ['amount']
  },
  admin_expenses: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/admin-expenses/route')).GET, '/api/admin-expenses'), 'entries') }),
    fields: { date: day('date'), description: text('description', 300), from: text('from_location'), to: text('to_location'), total: num('total_amount'), perPerson: num('per_person'), people: names('employees', 'name'), status: text('approval_status'), approvedBy: text('approved_by_name') },
    date: 'date', status: 'status', sum: ['total']
  },
  office_expenses: {
    load: async (ctx, i) => {
      const { months, period } = monthRange(ctx, i);
      const [first, last] = [months[0], months[months.length - 1]];
      if (!first) return { rows: [], period };
      const params = { fromYear: String(first[0]), fromMonth: String(first[1]), toYear: String(last[0]), toMonth: String(last[1]) };
      const rows = listOf(await call(ctx, (await import('@/app/api/office-operation-expenses/route')).GET, '/api/office-operation-expenses', params), 'records');
      return { rows: rows.filter((r) => !r.is_draft), period };
    },
    fields: { date: day('date'), use: text('usecase'), item: text('item_name'), quantity: num('item_qty'), amount: num('amount'), description: text('description', 300), office: text('office_location'), enteredBy: text('creator_name') },
    date: 'date', status: 'use', sum: ['amount']
  },
  assets: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/hr/assets/route')).GET, '/api/hr/assets')) }),
    fields: { person: text('employee_name'), department: text('department'), asset: text('asset_description'), model: text('brand_model'), serialNumber: text('serial_no'), condition: text('condition'), issued: day('issue_date'), returned: day('handover_date'), status: text('status'), remarks: text('remarks', 300) },
    date: 'issued', status: 'status'
  },
  appreciations: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/hr/appreciations/route')).GET, '/api/hr/appreciations'), 'rows') }),
    fields: { employee: text('employee_name'), department: text('employee_department'), category: text('category'), description: text('description', 300), nominatedBy: text('nominated_by_name'), status: text('status'), created: day('created_at') },
    date: 'created', status: 'status'
  },
  hiring_jobs: {
    load: async (ctx, i) => ({ rows: listOf(await call(ctx, (await import('@/app/api/hr/hiring/jobs/route')).GET, '/api/hr/hiring/jobs', { q: i.query }), 'jobs') }),
    fields: { code: text('job_code'), title: text('title'), department: text('department_name'), type: text('employment_type'), workMode: text('work_mode'), location: text('location'), vacancies: num('vacancies'), minExperience: num('min_experience'), deadline: day('deadline'), hiringManager: text('hiring_manager_name'), status: text('status') },
    date: 'deadline', status: 'status'
  },
  hiring_candidates: {
    load: async (ctx, i) => {
      const { GET } = await import('@/app/api/hr/hiring/applications/route');
      const rows: Row[] = [];
      for (let page = 1; page <= 10; page++) {
        const body = (await call(ctx, GET, '/api/hr/hiring/applications', { q: i.query, from: i.from, to: i.to, page: String(page), pageSize: '100' })) as Row;
        rows.push(...listOf(body, 'rows'));
        if (rows.length >= Number(body.total) || !listOf(body, 'rows').length) break;
      }
      return { rows };
    },
    fields: { candidate: text('candidate_name'), currentTitle: text('current_title'), experienceYears: num('total_experience'), job: text('job_title'), jobCode: text('job_code'), department: text('department'), source: text('source'), stage: text('stage'), aiScore: num('ai_score'), aiBand: text('ai_band'), hrRecommendation: text('hr_recommendation'), applied: day('applied_at') },
    date: 'applied', status: 'stage'
  },
  interviews: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/hr/hiring/interviews/route')).GET, '/api/hr/hiring/interviews', { scope: 'all' }), 'interviews') }),
    fields: { candidate: text('candidate_name'), job: text('job_title'), round: text('round_name'), stage: text('stage'), mode: text('mode'), date: day('scheduled_at'), minutes: num('duration_minutes'), interviewers: names('interviewers', 'name'), status: text('status') },
    date: 'date', status: 'status'
  },
  hr_expense_report: {
    load: async (ctx, i) => {
      const { period } = monthRange(ctx, i);
      const body = (await call(ctx, (await import('@/app/api/hr/reports/route')).GET, '/api/hr/reports', { from: period.from, to: period.to, groupBy: 'employee' })) as Row;
      return { rows: listOf(body, 'rows'), period };
    },
    fields: { employee: text('label'), department: text('sublabel'), employeeCode: text('code'), entries: num('entries'), total: num('total') },
    sum: ['total']
  },
  celebrations: {
    load: async (ctx) => {
      const body = (await call(ctx, (await import('@/app/api/hr/celebrations/route')).GET, '/api/hr/celebrations')) as Row;
      const counts = (body.countByCategory ?? {}) as Row;
      return { rows: listOf(body, 'categories').map((c) => ({ ...c, count: counts[String(c.key)] ?? 0 })) };
    },
    fields: { album: text('label'), items: num('count') },
    sum: ['items']
  },
  festivals: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/hr/festivals/route')).GET, '/api/hr/festivals')) }),
    fields: { festival: text('name'), date: day('date'), dateNotFinal: flag('provisional') },
    date: 'date'
  },
  knowledge: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/ai/knowledge/route')).GET, '/api/ai/knowledge'), 'entries') }),
    fields: { title: text('title'), kind: text('kind'), status: text('status'), version: num('version'), text: text('body', 400), effectiveFrom: day('effective_from'), reviewBy: day('review_by'), pastReview: flag('stale') },
    date: 'reviewBy', status: 'status'
  },
  customizations: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/admin/customizations/route')).GET, '/api/admin/customizations'), 'requests') }),
    fields: { number: text('number'), title: text('title'), category: text('category'), scope: text('scope', 300), priority: text('priority'), status: text('status'), requestedBy: text('requestedBy'), eta: day('eta'), created: day('createdAt') },
    date: 'created', status: 'status'
  },
  departments: {
    load: async (ctx) => ({ rows: listOf(await call(ctx, (await import('@/app/api/admin/departments/route')).GET, '/api/admin/departments')) }),
    fields: { name: text('name'), description: text('description', 200), status: text('status'), managers: names('managerNames') },
    status: 'status'
  },
  payments: {
    load: async (ctx) => {
      const { GET } = await import('@/app/api/accounts/payments/route');
      const rows: Row[] = [];
      for (let page = 1; page <= 20; page++) {
        const body = (await call(ctx, GET, '/api/accounts/payments', { page: String(page), pageSize: '100' })) as Row;
        rows.push(...listOf(body, 'items'));
        if (rows.length >= Number(body.total)) return { rows };
      }
      throw new Error('too many payments');
    },
    fields: { payee: text('payee'), description: text('description', 300), source: text('sourceLabel'), department: text('department'), amount: num('amount'), requestedBy: text('requestedBy'), approvedBy: text('approvedBy'), dueDate: day('dueDate'), status: text('status'), holdReason: text('holdReason'), created: day('createdAt') },
    date: 'created', status: 'status', sum: ['amount']
  }
};
