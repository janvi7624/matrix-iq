// Trash / Deleted records — the PURE half (no database, no React), so the
// allow-list and the purge guard are unit tested directly
// (tests/unit/trashRules.test.ts). The database half is lib/trashStore.ts.
//
// Most deletes in this app are soft (`paranoid: true` models get a
// deleted_at stamp). The Trash page lets Admin / Super Admin see those rows,
// put one back, or remove it for good. Purging is irreversible, so only the
// types listed in TRASH_TYPES below can be purged at all, and every purge is
// checked against the live foreign keys first (planPurge).

export const TRASH_ROLES = ['superadmin', 'admin'] as const;

export function canManageTrash(role: string | null | undefined): boolean {
  return !!role && (TRASH_ROLES as readonly string[]).includes(role);
}

type Row = Record<string, unknown>;

export interface TrashParentRef {
  /** Column on this record holding the parent's id. */
  column: string;
  /** Sequelize model name of the parent (looked up with paranoid: false). */
  model: string;
  /** What the parent is called in the UI, e.g. "Project". */
  label: string;
  display: (parent: Row) => string;
}

export interface TrashTypeConfig {
  /** Stable key used in URLs and the audit trail. */
  key: string;
  label: string;
  /** Sequelize model name (db[model]). */
  model: string;
  /** Physical table — must match the model's tableName; FK lookups use it. */
  table: string;
  displayName: (row: Row) => string;
  /**
   * Child tables that exist only as part of this record (its notes, line
   * items, comments, history). They are deleted together with it on purge —
   * live or soft-deleted alike — inside the same transaction.
   */
  ownedChildren: readonly string[];
  /**
   * Tables whose reference the database itself clears (ON DELETE SET NULL)
   * and whose rows are meant to outlive this record — e.g. AI usage logs
   * that keep their cost line but lose the lead link. Anything not owned or
   * detachable that still references the record blocks the purge.
   */
  detachable?: readonly string[];
  /** Shown next to the name, and checked on restore (restore the parent first). */
  parent?: TrashParentRef;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v));
const join = (...parts: unknown[]): string => parts.map(str).filter(Boolean).join(' — ');
const clip = (v: unknown, max = 80): string => {
  const s = str(v).replace(/\s+/g, ' ');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const day = (v: unknown): string => {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? str(v) : d.toISOString().slice(0, 10);
};

const projectName = (p: Row): string => str(p.project_name) || str(p.company) || str(p.client_name);
const PROJECT_PARENT: TrashParentRef = { column: 'project_id', model: 'Project', label: 'Project', display: projectName };
const TMS_PROJECT_PARENT = (column: string): TrashParentRef => ({
  column,
  model: 'TmsProject',
  label: 'Technical project',
  display: (p) => join(p.project_code, p.name)
});

// Custom module records keep their data in a free-form JSON `values` map;
// the first non-empty scalar is the best name available.
export function firstValue(values: unknown): string {
  if (!values || typeof values !== 'object') return '';
  for (const v of Object.values(values as Row)) {
    if (typeof v === 'string' && v.trim()) return clip(v);
    if (typeof v === 'number') return String(v);
  }
  return '';
}

// ---------------------------------------------------------------------------
// THE ALLOW-LIST. Only these types can be listed, restored or purged here.
//
// Deliberately NOT on it (never purgeable from this screen):
//  - users, departments, roles: identity and access. Everything references
//    them, and an account's history must stay attributable.
//  - audit_logs: the trail itself — this page writes to it, never deletes it.
//  - Anything financial or compliance-bearing: reimbursements and
//    reimbursement sheets, admin / office-operation expenses, payment holds,
//    accounts payments, billing / invoices, purchase orders, the PO register,
//    TMS BOM requests and procurement (approval + payment trail), daily
//    reports and everything hanging off them (entries, leave claims,
//    warnings, escalations, edit requests), sales targets.
//  - partners and partner documents: a contractual / KYC record, and
//    partners own user accounts.
//  - Configuration (daily report templates, lead score rules): managed and
//    retired on their own admin screens, not user data.
//  - lead_interactions / lead_ai_assessments: only ever purged as owned
//    children of their lead.
// A TMS project is purgeable only while nothing financial hangs off it: its
// BOM requests / procurement are not owned children, so any of them — live
// or deleted — blocks the purge (planPurge).
// ---------------------------------------------------------------------------
export const TRASH_TYPES: readonly TrashTypeConfig[] = [
  {
    key: 'project',
    label: 'Projects',
    model: 'Project',
    table: 'projects',
    displayName: projectName,
    ownedChildren: [
      'project_notes',
      'project_timeline_events',
      'project_deadline_extensions',
      'project_handover_requests',
      'project_technical_assignments',
      'project_technical_requests'
    ]
  },
  {
    key: 'lead',
    label: 'Leads',
    model: 'Lead',
    table: 'leads',
    displayName: (r) => join(r.name, r.company),
    ownedChildren: ['lead_interactions', 'lead_ai_assessments'],
    detachable: ['ai_runs']
  },
  {
    key: 'quotation',
    label: 'Quotations',
    model: 'Quotation',
    table: 'quotations',
    displayName: (r) => join(r.quotation_number, r.client_company || r.client_name),
    ownedChildren: ['quotation_products', 'quotation_follow_ups', 'partner_quotation_shares'],
    parent: PROJECT_PARENT
  },
  {
    key: 'marketing_request',
    label: 'Marketing requests',
    model: 'MarketingRequest',
    table: 'marketing_requests',
    displayName: (r) => clip(r.title),
    ownedChildren: ['marketing_request_comments'],
    parent: PROJECT_PARENT
  },
  {
    key: 'demo',
    label: 'Demo schedules',
    model: 'DemoSchedule',
    table: 'demo_schedule',
    displayName: (r) => join(r.company || r.client_name, day(r.scheduled_at)),
    ownedChildren: ['demo_product_lines'],
    parent: PROJECT_PARENT
  },
  {
    key: 'delivery_challan',
    label: 'Delivery challans',
    model: 'DeliveryChallan',
    table: 'delivery_challans',
    displayName: (r) => join(r.dc_number, r.client_name || r.custom_project_name),
    ownedChildren: ['delivery_challan_items'],
    parent: PROJECT_PARENT
  },
  {
    key: 'site_visit',
    label: 'Site visits',
    model: 'SiteVisit',
    table: 'site_visits',
    displayName: (r) => join(r.company_name, day(r.visit_date)),
    ownedChildren: ['site_visit_updates'],
    parent: PROJECT_PARENT
  },
  {
    key: 'negotiation',
    label: 'Negotiations',
    model: 'Negotiation',
    table: 'negotiations',
    displayName: (r) => join(r.person, day(r.discussion_date)) || clip(r.discussion),
    ownedChildren: [],
    parent: PROJECT_PARENT
  },
  {
    key: 'customer_response',
    label: 'Customer responses',
    model: 'CustomerResponse',
    table: 'customer_responses',
    displayName: (r) => join(r.response_type, clip(r.feedback, 60)),
    ownedChildren: [],
    parent: PROJECT_PARENT
  },
  {
    key: 'installation',
    label: 'Installations',
    model: 'Installation',
    table: 'installations',
    displayName: (r) => join(r.assigned_engineer, day(r.installation_date)),
    ownedChildren: [],
    parent: PROJECT_PARENT
  },
  {
    key: 'general_task',
    label: 'Tasks',
    model: 'GeneralTask',
    table: 'general_tasks',
    displayName: (r) => clip(r.title),
    ownedChildren: ['general_task_updates', 'general_task_deadline_changes'],
    parent: PROJECT_PARENT
  },
  {
    key: 'material',
    label: 'Materials',
    model: 'Material',
    table: 'materials',
    displayName: (r) => clip(r.title) || str(r.product),
    ownedChildren: ['material_access_logs'],
    parent: { column: 'folder_id', model: 'MaterialFolder', label: 'Folder', display: (p) => str(p.name) }
  },
  {
    key: 'material_folder',
    label: 'Material folders',
    model: 'MaterialFolder',
    table: 'material_folders',
    displayName: (r) => str(r.name),
    // Sub-folders and materials are NOT owned: a folder is purgeable only
    // once it is empty (its FKs are RESTRICT).
    ownedChildren: [],
    parent: { column: 'parent_id', model: 'MaterialFolder', label: 'Folder', display: (p) => str(p.name) }
  },
  {
    key: 'custom_module_record',
    label: 'Custom module records',
    model: 'CustomModuleRecord',
    table: 'custom_module_records',
    displayName: (r) => firstValue(r.values),
    ownedChildren: [],
    parent: { column: 'customModuleId', model: 'CustomModule', label: 'Module', display: (p) => str(p.name) }
  },
  {
    key: 'custom_module',
    label: 'Custom modules',
    model: 'CustomModule',
    table: 'custom_modules',
    displayName: (r) => join(r.name, r.key),
    // Its field definitions go with it; its records do not — a module that
    // still has records (live or deleted) is refused, purge those first.
    ownedChildren: ['custom_module_fields']
  },
  {
    key: 'product',
    label: 'Products',
    model: 'Product',
    table: 'products',
    displayName: (r) => join(r.name, r.sku),
    ownedChildren: ['product_pricing'],
    parent: { column: 'categoryId', model: 'ProductCategory', label: 'Category', display: (p) => str(p.name) }
  },
  {
    key: 'product_category',
    label: 'Product categories',
    model: 'ProductCategory',
    table: 'product_categories',
    displayName: (r) => str(r.name),
    ownedChildren: []
  },
  {
    key: 'support_ticket',
    label: 'Support tickets',
    model: 'SupportTicket',
    table: 'support_tickets',
    displayName: (r) => join(r.ticket_number, clip(r.title, 60)),
    ownedChildren: ['support_ticket_comments', 'support_ticket_status_history'],
    parent: PROJECT_PARENT
  },
  {
    key: 'partner_quotation_request',
    label: 'Partner quotation requests',
    model: 'PartnerQuotationRequest',
    table: 'partner_quotation_requests',
    displayName: (r) => clip(r.requirements, 60) || clip(r.products, 60),
    ownedChildren: [],
    parent: PROJECT_PARENT
  },
  {
    key: 'knowledge_entry',
    label: 'AI knowledge entries',
    model: 'KnowledgeEntry',
    table: 'knowledge_entries',
    displayName: (r) => clip(r.title),
    ownedChildren: []
  },
  {
    key: 'tms_project',
    label: 'Technical projects',
    model: 'TmsProject',
    table: 'tms_projects',
    displayName: (r) => join(r.project_code, r.name),
    // Tasks, BOM requests and procurement are NOT owned (the last two are
    // financial) — any of them, live or deleted, blocks the purge.
    ownedChildren: ['tms_project_deadline_extensions', 'tms_project_departments', 'tms_project_phases']
  },
  {
    key: 'tms_task',
    label: 'Technical tasks',
    model: 'TmsTask',
    table: 'tms_tasks',
    displayName: (r) => clip(r.name),
    ownedChildren: ['tms_task_updates', 'tms_task_deadline_extensions'],
    parent: TMS_PROJECT_PARENT('project_id')
  },
  {
    key: 'tms_project_phase',
    label: 'Technical project phases',
    model: 'TmsProjectPhase',
    table: 'tms_project_phases',
    displayName: (r) => str(r.name),
    ownedChildren: [],
    parent: TMS_PROJECT_PARENT('tms_project_id')
  }
];

/**
 * Tables that must never be purged from here — neither as an allow-listed
 * type nor as an owned child swept up by one. Enforced by the unit tests.
 */
export const NEVER_PURGEABLE_TABLES: readonly string[] = [
  'users',
  'departments',
  'roles',
  'audit_logs',
  'reimbursements',
  'reimbursement_sheets',
  'admin_expenses',
  'office_operation_expenses',
  'payment_holds',
  'accounts_payments',
  'invoices',
  'purchase_orders',
  'po_register_entries',
  'tms_bom_requests',
  'tms_procurement',
  'daily_reports',
  'daily_report_entries',
  'daily_report_leave_claims',
  'daily_report_warnings',
  'daily_report_escalations',
  'daily_report_edit_requests',
  'sales_targets',
  'partners',
  'partner_documents'
];

const BY_KEY = new Map(TRASH_TYPES.map((t) => [t.key, t]));

export function getTrashType(key: string | null | undefined): TrashTypeConfig | null {
  return (key && BY_KEY.get(key)) || null;
}

/** Display name with a fallback, so a row is never an empty cell. */
export function trashDisplayName(config: TrashTypeConfig, row: Row): string {
  return config.displayName(row) || `Untitled ${config.label.toLowerCase().replace(/s$/, '')}`;
}

// ---------------------------------------------------------------------------
// The purge guard.
// ---------------------------------------------------------------------------

/** pg_constraint.confdeltype: a = no action, r = restrict, c = cascade, n = set null, d = set default. */
export type FkDeleteRule = 'a' | 'r' | 'c' | 'n' | 'd';

export interface ReferenceCount {
  /** Referencing (child) table. */
  table: string;
  column: string;
  rule: FkDeleteRule;
  /** Rows pointing at the record that are live (or every row, for a table without deleted_at). */
  live: number;
  /** Rows pointing at the record that are themselves soft-deleted. */
  softDeleted: number;
}

export interface PurgePlan {
  ok: boolean;
  /** Owned child rows to delete first, in the same transaction. */
  cascade: { table: string; column: string; rows: number }[];
  /** Human-readable reasons the purge is refused. Empty when ok. */
  blockers: string[];
}

const humanTable = (table: string): string => table.replace(/_/g, ' ');
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Decides whether one record may be hard-deleted, given every foreign key
 * that points at its table and how many rows use each.
 *
 *  - owned child table          → deleted along with it (cascade list)
 *  - live referencing rows      → BLOCK, unless the table is declared
 *                                 detachable and the DB nulls the link
 *  - soft-deleted referencing   → fine when the DB nulls the link; otherwise
 *    rows                         BLOCK ("purge those first") — RESTRICT
 *                                 would fail, and CASCADE would silently
 *                                 destroy another type's trash.
 */
export function planPurge(config: TrashTypeConfig, refs: readonly ReferenceCount[]): PurgePlan {
  const owned = new Set(config.ownedChildren);
  const detachable = new Set(config.detachable ?? []);
  const cascade: PurgePlan['cascade'] = [];
  const blockers: string[] = [];

  for (const ref of refs) {
    const total = ref.live + ref.softDeleted;
    if (total === 0) continue;
    const nulls = ref.rule === 'n' || ref.rule === 'd';
    // A self-reference (e.g. a quotation's revisions) is never "owned".
    if (owned.has(ref.table) && ref.table !== config.table) {
      cascade.push({ table: ref.table, column: ref.column, rows: total });
      continue;
    }
    if (ref.live > 0 && !(nulls && detachable.has(ref.table))) {
      blockers.push(`${plural(ref.live, 'live record')} in ${humanTable(ref.table)} still reference it. Delete or re-link those first, or restore this record instead.`);
    }
    if (ref.softDeleted > 0 && !nulls) {
      blockers.push(`${plural(ref.softDeleted, 'deleted record')} in ${humanTable(ref.table)} still reference it. Purge those first.`);
    }
  }

  return { ok: blockers.length === 0, cascade, blockers };
}

// ---------------------------------------------------------------------------
// Request parsing.
// ---------------------------------------------------------------------------

export const TRASH_MAX_PAGE_SIZE = 100;
/** Bulk purge works through at most this many rows per request. */
export const TRASH_BULK_LIMIT = 200;
export const TRASH_MAX_DAYS = 3650;

export function parsePaging(page: unknown, pageSize: unknown): { page: number; pageSize: number } {
  const p = Math.floor(Number(page));
  const s = Math.floor(Number(pageSize));
  return {
    page: Number.isFinite(p) && p >= 1 ? p : 1,
    pageSize: Number.isFinite(s) && s >= 1 ? Math.min(s, TRASH_MAX_PAGE_SIZE) : 25
  };
}

/** A whole number of days, 0..TRASH_MAX_DAYS, or null when invalid. */
export function parseOlderThanDays(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > TRASH_MAX_DAYS) return null;
  return n;
}

/** Rows deleted strictly before this instant are "older than N days". */
export function purgeCutoff(days: number, now: Date = new Date()): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

/** Destructive endpoints require an explicit `confirm: true` in the body. */
export function isConfirmed(body: unknown): boolean {
  return !!body && typeof body === 'object' && (body as Row).confirm === true;
}
