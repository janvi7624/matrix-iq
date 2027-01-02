// The Module Master's vocabulary and default catalogue (docs/enterprise-saas-audit.md §5.1).
//
// Pure data and pure functions, no imports with side effects: safe for client
// components, the Platform UI and tests. The live catalogue is the
// platform_modules table (lib/entitlements.ts); DEFAULT_MODULE_CATALOG only
// seeds rows that are missing there, so Platform edits are never overwritten.
//
// A module ties three things together:
//   - key:           the commercial unit plans and entitlements talk about
//                    (the same keys as lib/plans.ts ModuleKey, so existing
//                    plans, add-ons and pricing keep working);
//   - navKeys:       the per-organization module_config tiles it unlocks
//                    (lib/moduleConfigStore.ts SEED_MODULES keys);
//   - routePrefixes: the page and API URLs it owns. A request whose path falls
//                    under a module's prefix needs that module.
// Anything that belongs to no module is CORE: every organization has it
// (sign-in, dashboard, users, roles, settings, notifications…).
// tests/unit/moduleCatalog.test.ts fails when a page or API folder or a
// module_config tile is in neither list, so nothing new is left unclassified.

export const MODULE_STATUSES = ['draft', 'active', 'deprecated', 'archived'] as const;
export type ModuleStatus = (typeof MODULE_STATUSES)[number];
export const MODULE_TIERS = ['standard', 'premium', 'custom'] as const;
export type ModuleTier = (typeof MODULE_TIERS)[number];
export const MODULE_AVAILABILITIES = ['platform', 'shared', 'org_specific'] as const;
export type ModuleAvailability = (typeof MODULE_AVAILABILITIES)[number];

export const MODULE_STATUS_LABEL: Record<ModuleStatus, string> = {
  draft: 'Draft',
  active: 'Active',
  deprecated: 'Deprecated',
  archived: 'Archived'
};
export const MODULE_TIER_LABEL: Record<ModuleTier, string> = { standard: 'Standard', premium: 'Premium', custom: 'Custom' };
export const MODULE_AVAILABILITY_LABEL: Record<ModuleAvailability, string> = {
  platform: 'Platform-wide',
  shared: 'Shared commercial',
  org_specific: 'One organization only'
};

export interface ModuleDefinition {
  key: string;
  name: string;
  description: string;
  category: string;
  version: string;
  status: ModuleStatus;
  tier: ModuleTier;
  availability: ModuleAvailability;
  /** Required when availability is 'org_specific': the only organization that may ever have it. */
  ownerOrganizationId: string | null;
  /** Add-on list price per month; null = not sold separately / quoted. */
  priceMonthly: number | null;
  /** Modules that must also be entitled for this one to work. */
  dependsOn: string[];
  navKeys: string[];
  routePrefixes: string[];
  sort: number;
}

/** Modules that grant access: a draft is not released yet, an archived one is withdrawn. */
export function moduleIsLive(m: Pick<ModuleDefinition, 'status'>): boolean {
  return m.status === 'active' || m.status === 'deprecated';
}

/** module_config tiles built with the no-code Custom Module Builder are keyed custom:<key>; they belong to this module. */
export const CUSTOM_RECORD_MODULE_KEY = 'customModules';
const CUSTOM_TILE_PREFIX = 'custom:';

type Seed = Omit<ModuleDefinition, 'version' | 'status' | 'availability' | 'ownerOrganizationId' | 'sort' | 'tier' | 'priceMonthly'> &
  Partial<Pick<ModuleDefinition, 'tier' | 'priceMonthly'>>;

const SEEDS: Seed[] = [
  {
    key: 'leads',
    name: 'Leads & CRM',
    category: 'Sales & CRM',
    description: 'Capture, assign, call and qualify leads; client master, follow-ups, sales targets and the AI sales assistant.',
    dependsOn: [],
    navKeys: ['leads', 'follow-ups', 'client-master', 'targets', 'ai-sales-agent', 'ai-knowledge', 'ai-acquisition'],
    routePrefixes: ['/leads', '/follow-ups', '/clients', '/targets', '/acquisition', '/ai', '/admin/ai', '/api/leads', '/api/follow-ups', '/api/clients', '/api/targets', '/api/acquisition', '/api/ai', '/api/admin/ai']
  },
  {
    key: 'quotations',
    name: 'Quotations',
    category: 'Sales & CRM',
    description: 'Product catalog, pricing, discounts and branded PDF quotations.',
    dependsOn: [],
    navKeys: ['quotation', 'my-quotations', 'product-master', 'product-catalog-overrides', 'product-manager', 'admin-product-managers'],
    routePrefixes: [
      '/quotation', '/my-quotations', '/quotation-history', '/product-manager', '/admin/products', '/admin/product-catalog', '/admin/product-managers',
      '/api/quotation', '/api/quotations', '/api/products', '/api/product-overrides', '/api/product-manager',
      '/api/admin/products', '/api/admin/product-overrides', '/api/admin/product-managers', '/api/admin/quotations'
    ]
  },
  {
    key: 'metaLeads',
    name: 'Meta lead ads',
    category: 'Sales & CRM',
    description: 'Facebook / Instagram lead forms flow straight into the CRM.',
    dependsOn: ['leads'],
    tier: 'premium',
    navKeys: ['meta-lead-integration'],
    routePrefixes: ['/admin/meta-integration', '/api/admin/meta-integration']
  },
  {
    key: 'partnerPortal',
    name: 'Partner portal',
    category: 'Sales & CRM',
    description: 'A separate, isolated portal for resellers and channel partners.',
    dependsOn: [],
    tier: 'premium',
    navKeys: [
      'partners', 'partner-analytics', 'quotation-requests', 'partner-dashboard', 'partner-profile', 'partner-team', 'partner-projects',
      'partner-quotations', 'partner-demos', 'partner-support', 'partner-materials', 'partner-marketing-requests'
    ],
    routePrefixes: ['/partner', '/partners', '/admin/partners', '/quotation-requests', '/api/partner', '/api/partners', '/api/admin/partners', '/api/quotation-requests']
  },
  {
    key: 'projects',
    name: 'Projects pipeline',
    category: 'Projects & operations',
    description: 'Stages from cold call to closure, with handovers, purchase orders, installation and back office.',
    dependsOn: [],
    navKeys: ['projects', 'billing', 'backoffice'],
    routePrefixes: [
      '/projects', '/billing', '/customer-response', '/negotiation', '/po', '/installation', '/backoffice',
      '/api/projects', '/api/billing', '/api/customer-response', '/api/negotiation', '/api/po', '/api/installation', '/api/delivery-challans', '/api/backoffice',
      '/api/admin/project-detail-reminders'
    ]
  },
  {
    key: 'tms',
    name: 'Task management (TMS)',
    category: 'Projects & operations',
    description: 'Phases, BOM approvals, procurement and deadline extensions.',
    dependsOn: [],
    navKeys: ['tms-projects', 'tms-dashboard', 'tms-tasks', 'tms-bom-requests', 'tms-procurement', 'tms-users', 'tms-tab-access', 'my-sold-projects', 'tms-completed-projects'],
    routePrefixes: ['/tms', '/api/tms']
  },
  {
    key: 'fieldOps',
    name: 'Demos & site visits',
    category: 'Projects & operations',
    description: 'Schedule and approve demos and site visits.',
    dependsOn: [],
    navKeys: ['site-visits', 'demo-schedule'],
    routePrefixes: ['/site-visits', '/demo-schedule', '/api/site-visits', '/api/demo-schedule']
  },
  {
    key: 'support',
    name: 'Support tickets',
    category: 'Projects & operations',
    description: 'Ticketing with SLA policies and status history.',
    dependsOn: [],
    navKeys: ['support-tickets'],
    routePrefixes: ['/support', '/api/support', '/api/admin/support']
  },
  {
    key: 'tasks',
    name: 'Tasks & planner',
    category: 'People & HR',
    description: 'Assign, review and reassign general tasks across teams.',
    dependsOn: [],
    navKeys: ['my-tasks', 'team-tasks', 'admin-task-assignment'],
    routePrefixes: ['/my-tasks', '/team-tasks', '/admin/task-planner', '/admin/task-assignment', '/api/my-tasks', '/api/team-tasks', '/api/general-tasks', '/api/admin/task-assignment']
  },
  {
    key: 'dailyReports',
    name: 'Daily reports',
    category: 'People & HR',
    description: 'Templates, reminders, warnings and monthly summaries.',
    dependsOn: [],
    navKeys: ['daily-report', 'team-daily-reports', 'hr-daily-reports', 'daily-report-config'],
    routePrefixes: ['/daily-reports', '/hr/daily-reports', '/admin/daily-report-config', '/api/daily-reports', '/api/admin/daily-report-config']
  },
  {
    key: 'attendance',
    name: 'Attendance, leave & HR',
    category: 'People & HR',
    description: 'Attendance and leave, appreciation, celebrations, festival greetings, asset management and hiring.',
    dependsOn: [],
    navKeys: ['hr-appreciation', 'hr-celebrations', 'hr-festivals', 'hr-assets', 'hr-hiring'],
    routePrefixes: [
      '/hr/attendance', '/hr/appreciation', '/hr/celebrations', '/hr/festivals', '/hr/assets', '/hr/hiring',
      '/api/attendance', '/api/appreciations', '/api/hr/attendance', '/api/hr/appreciations', '/api/hr/celebrations', '/api/hr/festivals', '/api/hr/assets', '/api/hr/hiring'
    ]
  },
  {
    key: 'performanceReview',
    name: 'Performance review',
    category: 'People & HR',
    description: 'Per-employee review built from the work already logged.',
    dependsOn: [],
    navKeys: ['performance-review'],
    routePrefixes: ['/admin/performance-review', '/api/admin/performance-review']
  },
  {
    key: 'expenses',
    name: 'Expenses & reimbursements',
    category: 'Finance',
    description: 'Travel, office, admin and reimbursement expenses with approval chains.',
    dependsOn: [],
    navKeys: ['travel-schedule', 'reimbursement', 'admin-expenses', 'office-operation-expenses', 'hr-reports'],
    routePrefixes: [
      '/travel-schedule', '/reimbursement', '/admin-expenses', '/office-operation-expenses', '/hr/reports',
      '/api/travel-schedule', '/api/reimbursement', '/api/admin-expenses', '/api/office-operation-expenses', '/api/hr/reports'
    ]
  },
  {
    key: 'accounts',
    name: 'Accounts & payments',
    category: 'Finance',
    description: 'Payment queue, holds, PO register and vendor assessment.',
    dependsOn: [],
    navKeys: ['accounts-payments', 'po-register', 'vendor-assessment'],
    routePrefixes: ['/accounts', '/po-register', '/vendor-assessment', '/api/accounts', '/api/po-register', '/api/vendor-assessments']
  },
  {
    key: 'marketingRequests',
    name: 'Marketing requests',
    category: 'Marketing',
    description: 'Creative requests with assignment, review and delivery, plus the materials library.',
    dependsOn: [],
    navKeys: ['marketing-requests', 'materials'],
    routePrefixes: ['/marketing-requests', '/materials', '/api/marketing-requests', '/api/marketing-roster', '/api/materials', '/api/material-folders', '/api/admin/materials']
  },
  {
    key: 'interiorDesign',
    name: 'Interior & modular design',
    category: 'Sales & CRM',
    description: 'Interior catalogue, room-by-room designs, live BOQ, versions and client share.',
    dependsOn: [],
    navKeys: ['interior-design', 'interior-catalogue'],
    routePrefixes: ['/interior', '/api/interior']
  },
  {
    key: 'festivalCampaigns',
    name: 'Festival campaigns',
    category: 'Marketing',
    description: 'Approved greeting email campaigns to your clients.',
    dependsOn: [],
    tier: 'premium',
    navKeys: [],
    routePrefixes: ['/festival-campaigns', '/api/festival-campaigns']
  },
  {
    key: 'analytics',
    name: 'Analytics & dashboards',
    category: 'Platform',
    description: 'Department health, targets and person-level dashboards.',
    dependsOn: [],
    navKeys: ['analytics'],
    routePrefixes: ['/analytics']
  },
  {
    key: 'customModules',
    name: 'Custom Module Builder',
    category: 'Platform',
    description: 'Organization admins build their own record types and fields without code.',
    dependsOn: [],
    tier: 'premium',
    navKeys: ['custom-modules'],
    routePrefixes: ['/modules', '/admin/custom-modules', '/api/custom-modules', '/api/admin/custom-modules']
  },
  {
    key: 'auditLog',
    name: 'Audit log',
    category: 'Platform',
    description: 'Who changed what, and when, across the organization.',
    dependsOn: [],
    navKeys: ['audit-log'],
    routePrefixes: ['/admin/audit-log', '/api/admin/audit-log']
  },
  {
    // TMS → Projects (a browser-only demo for now). Its own module so the
    // Platform decides which organizations get it; no plan includes it and its
    // screen is seeded switched off (lib/moduleConfigStore.ts).
    key: 'tmsProjects',
    name: 'Projects workspace (TMS)',
    category: 'Projects & operations',
    description: 'Project dashboards and workspaces under TMS: tasks, Kanban board, list, timeline, team and activity.',
    dependsOn: [],
    navKeys: ['tms-projects-workspace'],
    routePrefixes: ['/tms/workspace']
  },
  {
    // CRM – Sales Workspace (a browser-only demo for now): its own sidebar
    // section, separate from the Sales section's Leads / Quotations. No plan
    // includes it and its screens are seeded switched off.
    key: 'salesCrm',
    name: 'CRM – Sales Workspace',
    category: 'Sales & CRM',
    description: 'Zoho-style CRM workspace: leads, contacts, accounts, deals, activities, pipeline, campaigns, reports and settings.',
    dependsOn: [],
    navKeys: ['crm-dashboard', 'crm-leads', 'crm-contacts', 'crm-accounts', 'crm-deals', 'crm-activities', 'crm-pipeline', 'crm-campaigns', 'crm-reports', 'crm-settings'],
    routePrefixes: ['/crm']
  }
];

export const DEFAULT_MODULE_CATALOG: ModuleDefinition[] = SEEDS.map((s, i) => ({
  ...s,
  version: '1.0.0',
  status: 'active',
  tier: s.tier ?? 'standard',
  availability: 'platform',
  ownerOrganizationId: null,
  priceMonthly: s.priceMonthly ?? null,
  sort: i
}));

/** module_config tiles every organization has, whatever its plan. */
export const CORE_NAV_KEYS: readonly string[] = [
  'feedback', 'admin-feedback', 'user-management', 'role-management', 'department-master', 'app-settings',
  'module-manager', 'trash', 'hr-employees', 'employee-exit', 'customization-requests', 'infrastructure-settings', 'billing-settings'
];

/**
 * URL prefixes that are core. Mostly documentation for the classification
 * test: at runtime anything no module claims is allowed. '/admin' and
 * '/api/admin' (and the /hr pair) are core only for what is left after the
 * longer module prefixes above take their sub-paths.
 */
export const CORE_ROUTE_PREFIXES: readonly string[] = [
  '/', '/login', '/change-password', '/profile', '/features', '/pricing', '/request-demo', '/about', '/contact', '/terms', '/privacy', '/business-management-software-india', '/resources', '/robots.txt', '/.well-known', '/feedback', '/feedback-forms', '/employee-exit',
  '/admin', '/hr', '/platform', '/settings',
  '/api/auth', '/api/chat', '/api/config', '/api/countries', '/api/dashboard', '/api/departments', '/api/health', '/api/modules', '/api/notifications',
  // Product names and lists shared by Quotations, Demos, Site Visits and the PO Register.
  '/api/product-catalog',
  '/api/profile', '/api/search', '/api/sidebar', '/api/uploads', '/api/user-admin', '/api/users', '/api/announcements', '/api/cron',
  '/api/public', '/share', '/careers', '/api/platform', '/api/integrations', '/api/feedback', '/api/feedback-forms', '/api/employee-exit', '/api/hr-dashboard',
  '/api/admin', '/api/hr', '/api/settings', '/api/technical-roster'
];

/**
 * People pickers several modules share: core even when a Module Master row
 * still lists them. /api/technical-roster picks the technical person for
 * demos, site visits, projects and quotations, so an organization without TMS
 * needs it too.
 */
const SHARED_LOOKUP_PREFIXES: readonly string[] = ['/api/technical-roster'];

/** Tiles added after the Module Master was seeded, so its stored rows may not list them. Used only when no row does. */
const LATE_TILE_OWNERS: Record<string, string> = { 'tms-completed-projects': 'tms', 'partner-workspace': 'partnerPortal' };

function normalizePath(path: string): string {
  const clean = (path.split('?')[0] || '/').replace(/\/+$/, '');
  return clean === '' ? '/' : clean;
}

/** Whether `path` is `prefix` itself or below it, on a segment boundary ('/po' covers '/po/1', not '/po-register'). */
export function pathUnder(path: string, prefix: string): boolean {
  const p = normalizePath(path);
  const pre = normalizePath(prefix);
  return p === pre || p.startsWith(pre === '/' ? '/' : pre + '/');
}

/** The module that owns a URL path (longest matching prefix wins), or null when the path is core. */
export function moduleForPath<T extends Pick<ModuleDefinition, 'key' | 'routePrefixes'>>(path: string, modules: readonly T[]): T | null {
  if (SHARED_LOOKUP_PREFIXES.some((prefix) => pathUnder(path, prefix))) return null;
  let best: T | null = null;
  let bestLength = -1;
  for (const m of modules) {
    for (const prefix of m.routePrefixes) {
      if (prefix !== '/' && pathUnder(path, prefix) && prefix.length > bestLength) {
        best = m;
        bestLength = prefix.length;
      }
    }
  }
  return best;
}

/** The module that owns a module_config tile key, or null when the tile is core. */
export function moduleForNavKey<T extends Pick<ModuleDefinition, 'key' | 'navKeys'>>(navKey: string, modules: readonly T[]): T | null {
  if (navKey.startsWith(CUSTOM_TILE_PREFIX)) return modules.find((m) => m.key === CUSTOM_RECORD_MODULE_KEY) ?? null;
  return modules.find((m) => m.navKeys.includes(navKey)) ?? modules.find((m) => m.key === LATE_TILE_OWNERS[navKey]) ?? null;
}

/** Shape check for a module key typed in the Platform (matches the platform_modules CHECK constraint). */
export function isValidModuleKey(key: string): boolean {
  return /^[a-z][a-zA-Z0-9-]{1,59}$/.test(key);
}

/** A route prefix typed in the Platform: an absolute path of plain segments. */
export function isValidRoutePrefix(prefix: string): boolean {
  return /^\/[a-z0-9][a-z0-9\-/]*$/i.test(prefix) && !prefix.includes('//') && !prefix.endsWith('/') && prefix !== '/api';
}

export class ModuleInputError extends Error {}

/**
 * Validates the Module Master editor's payload. `existingKeys`: every module
 * key already defined (dependencies must name one; a new key must not clash).
 * Pure.
 */
export function parseModuleInput(raw: Record<string, unknown>, isNew: boolean, existingKeys: ReadonlySet<string>): Omit<ModuleDefinition, 'sort'> & { sort: number } {
  const s = (k: string, max: number) => (typeof raw[k] === 'string' ? (raw[k] as string).trim().slice(0, max) : '');
  const list = (k: string): string[] => {
    const v = raw[k];
    const items = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\n,]/) : [];
    return [...new Set(items.map((x) => String(x).trim()).filter(Boolean))];
  };
  const key = s('key', 60);
  if (!isValidModuleKey(key)) throw new ModuleInputError('Module key: start with a lowercase letter; letters, digits and hyphens only (e.g. "assetTracking").');
  if (isNew && existingKeys.has(key)) throw new ModuleInputError(`A module with key "${key}" already exists.`);
  const name = s('name', 120);
  if (!name) throw new ModuleInputError('Module name is required.');
  const status = (s('status', 12) || 'draft') as ModuleStatus;
  if (!MODULE_STATUSES.includes(status)) throw new ModuleInputError('Unknown status.');
  const tier = (s('tier', 12) || 'standard') as ModuleTier;
  if (!MODULE_TIERS.includes(tier)) throw new ModuleInputError('Unknown tier.');
  const availability = (s('availability', 16) || 'platform') as ModuleAvailability;
  if (!MODULE_AVAILABILITIES.includes(availability)) throw new ModuleInputError('Unknown availability.');
  const owner = s('ownerOrganizationId', 36) || null;
  if (availability === 'org_specific' && !owner) throw new ModuleInputError('A module for one organization needs its owner organization.');
  if (owner && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(owner)) throw new ModuleInputError('Owner organization is not valid.');
  const version = s('version', 20) || '1.0.0';
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new ModuleInputError('Version: major.minor.patch, e.g. 1.2.0.');
  let priceMonthly: number | null = null;
  if (raw.priceMonthly !== '' && raw.priceMonthly !== null && raw.priceMonthly !== undefined) {
    const n = Number(raw.priceMonthly);
    if (!Number.isFinite(n) || n < 0) throw new ModuleInputError('Price must be a positive number or empty.');
    priceMonthly = Math.round(n * 100) / 100;
  }
  const dependsOn = list('dependsOn');
  for (const d of dependsOn) {
    if (d === key) throw new ModuleInputError('A module cannot depend on itself.');
    if (!existingKeys.has(d)) throw new ModuleInputError(`Unknown dependency "${d}".`);
  }
  const navKeys = list('navKeys');
  for (const n of navKeys) if (!/^[a-z0-9][a-z0-9:-]{0,99}$/.test(n)) throw new ModuleInputError(`Navigation key "${n}" is not valid.`);
  const routePrefixes = list('routePrefixes');
  for (const p of routePrefixes) if (!isValidRoutePrefix(p)) throw new ModuleInputError(`Route "${p}" must be an absolute path like /inventory or /api/inventory.`);
  const sort = Number.isInteger(Number(raw.sort)) ? Number(raw.sort) : 0;
  return {
    key, name, description: s('description', 2000), category: s('category', 60) || 'General', version, status, tier, availability,
    ownerOrganizationId: availability === 'org_specific' ? owner : null, priceMonthly, dependsOn, navKeys, routePrefixes, sort
  };
}

/** Modules whose route prefixes overlap another module's exactly — two owners for one URL. Pure. */
/**
 * What each stored Module Master row is missing from the code's catalog: the
 * navigation keys (sidebar screens) and route prefixes added to a default
 * module after its row was first seeded. Without this a new sidebar screen
 * stays unclaimed — the Platform lists it as "always on", leaves it out of
 * the counts and cannot switch it off. Only additions: nothing the Platform
 * edited is removed, and a key or route another row already owns (moved there
 * on purpose) is left where it is. Pure — exported for tests.
 */
export function catalogAdditions(
  catalog: readonly Pick<ModuleDefinition, 'key' | 'navKeys' | 'routePrefixes'>[],
  stored: readonly Pick<ModuleDefinition, 'key' | 'navKeys' | 'routePrefixes'>[]
): { key: string; navKeys: string[]; routePrefixes: string[] }[] {
  const ownedNav = new Set(stored.flatMap((m) => m.navKeys));
  const ownedRoutes = new Set(stored.flatMap((m) => m.routePrefixes));
  const out: { key: string; navKeys: string[]; routePrefixes: string[] }[] = [];
  for (const def of catalog) {
    if (!stored.some((m) => m.key === def.key)) continue;
    const navKeys = def.navKeys.filter((k) => !ownedNav.has(k));
    const routePrefixes = def.routePrefixes.filter((r) => !ownedRoutes.has(r));
    if (navKeys.length || routePrefixes.length) out.push({ key: def.key, navKeys, routePrefixes });
  }
  return out;
}

export function duplicateRoutePrefixes(modules: readonly Pick<ModuleDefinition, 'key' | 'routePrefixes'>[]): string[] {
  const seen = new Map<string, string>();
  const dupes: string[] = [];
  for (const m of modules) {
    for (const p of m.routePrefixes) {
      const owner = seen.get(p);
      if (owner && owner !== m.key) dupes.push(`${p} (${owner}, ${m.key})`);
      else seen.set(p, m.key);
    }
  }
  return dupes;
}
