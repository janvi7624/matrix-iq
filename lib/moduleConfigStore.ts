import { Model } from 'sequelize';
import { FEEDBACK_MODULE_KEY, isFeedbackWindowOpen } from './feedbackWindow';
import { ModuleConfigRecord, UserRole } from './types';
import { db, isUuid } from './db';
import { cached, invalidateCache } from './memoCache';
import { configOrgId } from './tenant/configOrg';
import { isTopRole } from './orgTopRole';
import { blockedPrefixesForOrg, checkNavKeyEntitlement, filterEntitledTiles } from './entitlements';
import { modulePath } from './modulePathGate';
import { TMS_ROLE_KEYS, TMS_DEPARTMENTS } from './tmsConstants';
import { SALES_DEPARTMENTS } from './technicalRoles';
import { AI_ADMIN_ROLES } from './ai/aiAccess';
import {
  PARTNER_MARKETING_SECTION,
  PARTNER_PORTAL_MODULE_KEYS,
  PARTNER_ROLE_KEYS,
  PARTNER_SALES_SECTION,
  PARTNER_SECTION,
  PARTNER_SUPPORT_SECTION
} from './partnerRoles';
import { canAccessHrExpenseModule, isHrExpenseModule } from './hrExpenseAccess';
import { PARTNER_WORKSPACE_MODULE_KEY, canSeePartnerWorkspace, isPartnerWorkspaceModule } from './partnerWorkspaceAccess';
import { isPoRegisterTeam } from './poRegisterAccess';
import { ASSET_MODULE_KEY, canAccessAssets } from './assetAccess';
import { HIRING_MODULE_KEY, canAccessHiring } from './hiring/access';

// listModuleConfigs() (and its seed/reconcile pass) used to run in full on
// every module-gated request — proxy.ts's own comment already flagged this
// as "a redundant round trip paid constantly." Caching the resolved list
// (with a short TTL as a backstop, and an explicit invalidate on every write
// path below) turns that into one seed/reconcile pass per TTL window instead
// of one per request, everywhere from Sidebar/Dashboard down to every single
// module's own access-control check (isModuleAccessAllowed).
const MODULES_CACHE_PREFIX = 'modules:';

// module_config holds one full set of rows per organization. It is scoped
// here explicitly as well as by the TENANT_SCOPING hooks — without this every
// org's copy of each module showed up in the sidebar side by side. Jobs
// (runAsOrg) and requests resolve their own org; with neither, configOrgId
// decides by scoping mode (NANTA when off/observe, an error when enforced).
function moduleOrgId(): Promise<string> {
  return configOrgId('module config');
}
const orgWhere = (orgId: string, where: Record<string, unknown> = {}) => ({ ...where, organization_id: orgId }) as never;
async function invalidateModules(): Promise<void> {
  invalidateCache(MODULES_CACHE_PREFIX + (await moduleOrgId()));
}
const MODULES_CACHE_TTL_MS = 5 * 60_000; // invalidated on every write; TTL only bounds out-of-band edits

// 'technical' role retired (Sept 2026), merged into TMS's 'engineer' role —
// see lib/roleStore.ts. 'engineer' takes over its spot here.
const ALL_ROLES: UserRole[] = ['superadmin', 'admin', 'manager', 'engineer', 'backoffice', 'user', 'marketing', 'accounts', 'hr'];
const PRIVILEGED_ROLES: UserRole[] = ['superadmin', 'admin', 'manager'];

// TMS (Technical Management System) — Robotics/AI/AV/R&D-only, see
// lib/tmsAccess.ts. Only Admin/Super Admin get automatic oversight here —
// deliberately NOT the generic 'manager' role (PRIVILEGED_ROLES), which
// would otherwise let a Sales/HR/Accounts/... manager see TMS too, since
// isPrivileged is true for every manager account. TMS's own roster
// (technical-manager/team-lead/engineer/technician) is what a real TMS
// department head should actually be given, not the main app's 'manager'
// role — see isModuleAccessAllowed's TMS special-case below, which is what
// actually enforces this (this list alone isn't enough: the generic
// isPrivileged bypass there would still let a manager through).
const TMS_OVERSIGHT_ROLES: UserRole[] = ['superadmin', 'admin'];
const TMS_ALL_ROLES: UserRole[] = [...TMS_OVERSIGHT_ROLES, 'technical-manager', 'team-lead', 'engineer', 'technician'];
const TMS_MANAGER_ONLY_ROLES: UserRole[] = [...TMS_OVERSIGHT_ROLES, 'technical-manager'];
// visibleToDepartments wants a mutable string[]; TMS_DEPARTMENTS is a
// `readonly` const tuple (shared with client-safe tmsConstants.ts consumers
// that rely on it staying a literal tuple), so spread into a plain array
// here rather than loosening the shared constant's type.
const TMS_DEPARTMENT_LIST: string[] = [...TMS_DEPARTMENTS];

// HR-scoped modules — the HR/Admin department's own records. Admin and Super
// Admin keep oversight, but the generic 'manager' role is deliberately NOT
// given access: that role covers every department's managers (Sales, Accounts,
// Technical, ...), and this is HR's own data.
//
// Same problem TMS has: visibleToRoles alone can't express that, because
// isModuleAccessAllowed's generic isPrivileged bypass is true for every
// manager account and would let them straight through regardless of what's in
// the list. Listing the key here routes it through HR_MODULE_ROLES instead of
// viewer.isPrivileged.
const HR_MODULE_ROLES: UserRole[] = ['hr', 'superadmin', 'admin'];
const HR_RESTRICTED_KEYS = new Set(['office-operation-expenses', 'hr-employees', 'hr-reports', 'hr-daily-reports', 'hr-festivals']);

// Accounts, for exactly the same reason. The payment queue is the Accounts
// team's and the admins' — it previously listed 'manager' in visibleToRoles
// AND got the isPrivileged bypass, so every manager in the company saw the
// whole payment queue: Sales managers, the Back Office manager, all of them.
// Expressed as roles rather than departments deliberately: superadmin accounts
// carry no department at all, so a department gate would lock out the very
// people who must never be locked out. The Accounts department's own manager
// keeps access through lib/accountsPaymentAccess.ts, which is a configured
// grant rather than a side effect of the privileged flag.
const ACCOUNTS_MODULE_ROLES: UserRole[] = ['accounts', 'superadmin', 'admin'];
const ACCOUNTS_RESTRICTED_KEYS = new Set(['accounts-payments']);

// Product Manager admin overview — "visible to admin and super admin only",
// not the generic isPrivileged bypass (true for every 'manager' account too,
// same reasoning as TMS/HR/Accounts above).
const PRODUCT_MANAGER_ADMIN_ROLES: UserRole[] = ['superadmin', 'admin'];
const PRODUCT_MANAGER_ADMIN_RESTRICTED_KEYS = new Set(['admin-product-managers']);

// Partner Portal, for the same structural reason as TMS/HR/Accounts above,
// but stricter — and this is the one set where the generic isPrivileged
// bypass must be refused in BOTH directions:
//
//   outward  an internal account (every 'manager' has isPrivileged) would
//            otherwise see six partner-facing tiles that would 403 the
//            moment they were clicked, since proxy.ts blocks staff from the
//            /partner area entirely.
//   inward   partner roles are deliberately absent from ALL_ROLES (see
//            lib/partnerRoles.ts), so the `visibleToRoles.includes(role)`
//            fallback at the bottom of isModuleAccessAllowed would reject
//            the very accounts these tiles exist for.
//
// So membership here is resolved by partnerId — the real binding — rather
// than by role, which is also what keeps a mis-assigned partner role from
// being enough on its own to reach the portal.
const PARTNER_RESTRICTED_KEYS = new Set<string>(PARTNER_PORTAL_MODULE_KEYS);

// AI Sales Agent, for the same structural reason as TMS/HR/Accounts above.
// These screens hold the provider choice, the spend log, the real-lead
// data-approval list and the scoring weights — commercial and privacy
// controls, not department preferences. visibleToRoles alone cannot keep
// 'manager' out, because isModuleAccessAllowed's generic isPrivileged bypass
// is true for every manager account and would return true before the role
// list was ever consulted. Listing the keys here routes them through
// AI_ADMIN_ROLES instead.
//
// That list is IMPORTED from lib/ai/aiAccess.ts, not re-declared here. The
// API routes check it directly, so a second copy could drift — and the drift
// would be invisible, with the nav no longer matching what the endpoints
// allow, in whichever direction the stale copy happened to point. One list,
// two enforcement points.
// ai-sales-agent ONLY. ai-knowledge is deliberately NOT here: knowledge
// belongs to the department that owns the products, so a department manager
// must be able to reach it, and membership of this set would answer
// AI_ADMIN_ROLES.includes(role) and hide the tile from them. It is gated
// through MANAGER_GATED_KEYS instead — see below.
const AI_RESTRICTED_KEYS = new Set(['ai-sales-agent']);

/**
 * Whether a portal tile is meant for this partner account's role.
 *
 * The partner branches used to decide from the KEY alone, which was fine
 * while every portal tile was for both partner roles. 'partner-team' (Team
 * Logins) is Partner Admin only, and without a role check a Partner User saw
 * the tile and was then bounced by the page guard — the "controls that 403
 * when clicked" problem PartnerShell's own comment warns against.
 *
 * The fallback matters as much as the rule. A partner-bound account that
 * somehow holds an INTERNAL role is a data error, not a privilege — and
 * requiring visibleToRoles.includes(role) outright would leave it confined to
 * the portal (partnerId wins, as it must) while seeing no portal tile at all:
 * locked out of the product entirely. Such an account is instead treated as
 * the least-privileged partner, so the portal still works and admin-only
 * tiles still stay hidden. The page and the API each re-check 'partner-admin'
 * themselves, so nothing rests on this being the only guard.
 */
function partnerTileAllowsRole(module: { visibleToRoles: readonly string[] }, role: string): boolean {
  const isPartnerRole = (PARTNER_ROLE_KEYS as readonly string[]).includes(role);
  return module.visibleToRoles.includes(isPartnerRole ? role : 'partner-user');
}
// The internal half of the feature: managing partners, and the support desk.
// Ordinary internal modules — nothing special, listed only for readability.
const PARTNER_INTERNAL_ROLES: UserRole[] = ['superadmin', 'admin', 'manager'];

// Keys that need "is this viewer a recognized manager of ANY department"
// instead of a static role list — HR/TMS above can hard-code a role set
// because HR and TMS each map onto one fixed role family; a cross-department
// manager check has no such fixed role to key off (Department.managerIds
// membership is independent of role — 'technical-manager', a plain 'user',
// or a legacy 'manager' account can all be a department's manager), so the
// caller resolves it (see lib/departmentStore.ts's isUserADepartmentManager)
// and passes it in as viewer.isDepartmentManager.
// 'team-daily-reports' joins team-tasks here for exactly the same reason: who
// may see a team's daily reports is "manager of some department"
// (Department.managerIds), which no static visibleToRoles list can express —
// a department's manager may hold any role at all.
// hr-appreciation joins for the same reason: managers / department heads
// submit appreciations for their team, whatever role they hold. The HR
// Manager (a department manager too) reviews them; admins are privileged.
// The page and API apply the exact rule (lib/appreciationAccess.ts).
// user-management and employee-exit join so every department head — whatever
// role they hold (technical-manager, hr, marketing, engineer…) — can add and
// edit people in their own department and exit them. The routes enforce the
// department boundary and the non-admin role list (lib/userAdminScope.ts,
// resolveDepartmentOnlyScope); proxy.ts lets department heads into exactly
// the User Management screen via the departmentHead session claim.
// ai-knowledge is here for the reason this set exists: a department manager
// can hold ANY role (technical-manager, engineer, plain 'user', legacy
// 'manager'), so no static visibleToRoles list can name them, and the
// isDepartmentManager flag is the only thing that can. Admins keep access
// through the isPrivileged arm, because somebody has to be able to fix a
// department whose manager has left.
const MANAGER_GATED_KEYS = new Set(['team-tasks', 'team-daily-reports', 'hr-appreciation', 'user-management', 'employee-exit', 'ai-knowledge']);
// "My Products" — shown only to Product Managers (anyone managing at least one
// product). The caller resolves isProductManager and passes it in.
const PRODUCT_MANAGER_KEY = 'product-manager';

// TMS accounts also need a handful of Sales-section modules (their project
// dashboard is tied to Project.assigned_technical_person_id, and they work
// alongside Sales day to day) — added on top of the standard 6 roles, not
// instead of them. Demo Schedule is included here for VISIBILITY only; TMS
// roles are additionally blocked from actually creating a request (see
// app/api/demo-schedule/route.ts POST and components/DemoScheduleView.tsx)
// — they can see the queue, not submit new requests.
const SALES_ROLES_WITH_TMS: UserRole[] = [...ALL_ROLES, ...TMS_ROLE_KEYS];

// 'my-sold-projects' and 'analytics' specifically, carved out of HR: HR
// never sells and never needs pipeline analytics, unlike Marketing/Accounts/
// Back Office/Engineer, who stay on the shared ALL_ROLES/SALES_ROLES_WITH_TMS
// baseline above. Not a role-capability change — HR keeps every other
// ALL_ROLES/SALES_ROLES_WITH_TMS module; only these two tiles are narrowed.
const ALL_ROLES_NO_HR: UserRole[] = ALL_ROLES.filter((r) => r !== 'hr');
const SALES_ROLES_WITH_TMS_NO_HR: UserRole[] = SALES_ROLES_WITH_TMS.filter((r) => r !== 'hr');

// Seeded from the tiles that used to be hardcoded in components/Dashboard.tsx
// — first read produces the exact same dashboard as before Module Manager
// existed. From here on, Admin edits this instead of a developer editing
// Dashboard.tsx. Any built-in route not listed here (e.g. brand-new pages
// added later without a matching seed) simply won't appear until an admin
// adds it via Module Manager.
const SEED_MODULES: Omit<ModuleConfigRecord, 'id'>[] = [
  // Temporary: a short feedback drive that closes on its own (see
  // lib/feedbackWindow.ts). Listed here so the reconciliation below adds it
  // to an existing database, and visible to EVERY role because the point is
  // to hear from everyone — what each person is asked about is scoped to
  // their own modules inside the form, not by hiding the tile.
  { key: 'feedback', label: 'Your Feedback', desc: 'Tell us how MatrixIQ is working for your role — open for a short period only.', icon: 'message-square', href: '/feedback', section: 'Workspace', order: 99, enabled: true, isCustom: false, visibleToRoles: ALL_ROLES },
  // The admin side of the same drive. Stays available after the window
  // closes — collecting stops, reading does not.
  { key: 'admin-feedback', label: 'Staff Feedback', desc: 'What the team said about MatrixIQ, by person and by feature.', icon: 'message-square', href: '/admin/feedback', section: 'Administration', order: 98, enabled: true, isCustom: false, visibleToRoles: ['superadmin', 'admin'] },
  // Ownership is just Product.createdBy — anyone who has created a catalog
  // product sees their own rollup here; visible to everyone the same way
  // 'feedback' is, since there's no separate "Product Manager" role to gate
  // on (see lib/productManagerStore.ts). Someone who has created nothing
  // just sees an empty state.
  { key: 'product-manager', label: 'My Products', desc: 'Products you created, their Pending/Won/Lost value across every quotation, and your own feedback/action/plan log.', icon: 'package', href: '/product-manager', section: 'Workspace', order: 97, enabled: true, isCustom: false, visibleToRoles: ALL_ROLES },
  // The admin side — every Product Manager's rollup in one place. Strictly
  // admin/superadmin, see PRODUCT_MANAGER_ADMIN_RESTRICTED_KEYS below.
  // AI Sales Agent. Enabled now that the pages exist — they were seeded
  // disabled while only the APIs did, because a tile that 404s is worse than
  // no tile. Two tiles cover five screens: these are the entry points, and
  // AiAdminTabs moves between Settings / Chatbot / Scoring Rules / Run Log / Knowledge
  // once you are inside. Four tiles for one job would make the
  // Administration section longer without making anything easier to find.
  { key: 'ai-sales-agent', label: 'AI Settings', desc: 'Provider, spend policy, data approval and the per-department pilot switch.', icon: 'settings', href: '/admin/ai/settings', section: 'Administration', order: 94, enabled: true, isCustom: false, visibleToRoles: ['superadmin', 'admin'] },
  // href is /ai/knowledge, NOT /admin/ai/knowledge: /admin is admin-only in
  // proxy.ts, which would lock out the department managers this screen is
  // for. visibleToRoles still names the admin pair, but MANAGER_GATED_KEYS
  // bypasses that list entirely — it has to, since a department manager's
  // role could be anything.
  { key: 'ai-knowledge', label: 'AI Knowledge', desc: 'Approved product knowledge the AI may cite, per department, with conflicts flagged.', icon: 'library', href: '/ai/knowledge', section: 'Administration', order: 95, enabled: true, isCustom: false, visibleToRoles: ['superadmin', 'admin'] },
  { key: 'admin-product-managers', label: 'Product Managers', desc: "Every Product Manager's Pending/Won/Lost rollup, by person.", icon: 'package', href: '/admin/product-managers', section: 'Administration', order: 96, enabled: true, isCustom: false, visibleToRoles: ['superadmin', 'admin'] },
  // Sales' everyday follow-up checklist (leads, deals, call-backs, quotations due
  // today) — also emailed each morning. Sales departments only; privileged
  // roles bypass the department gate as everywhere else.
  { key: 'follow-ups', label: 'Follow-up Sheet', desc: "Today's follow-ups — leads, deals, call-backs and quotations due — with a line for each one's feedback.", icon: 'clipboard-list', href: '/follow-ups', section: 'Sales', order: 0, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS, visibleToDepartments: [...SALES_DEPARTMENTS] },
  { key: 'projects', label: 'Project Dashboard', desc: 'Every sales project — site visit to close — with a full pipeline timeline.', icon: 'folder-kanban', href: '/projects', section: 'Sales', order: 1, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  // my-quotations absorbed as a second tab on this same page — see
  // ABSORBED_INTO_MERGED_PAGE; key/visibleToRoles unchanged so each tab's own
  // permission data is untouched.
  { key: 'quotation', label: 'Quotations', desc: "Create a new quotation, or search and follow up on quotations you've already created.", icon: 'file-text', href: '/quotation', section: 'Sales', order: 2, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  // SALES_ROLES_WITH_TMS (not ALL_ROLES) — technical staff can issue
  // quotations too, and need the nav entry to find them again. See
  // MY_QUOTATIONS_TMS_ACCESS_KEY below.
  { key: 'my-quotations', label: 'Existing Quotations', desc: "Every quotation you've created, with status, versions, and follow-ups.", icon: 'clipboard-list', href: '/my-quotations', section: 'Sales', order: 3, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  { key: 'quotation-requests', label: 'Partner Quotation Requests', desc: 'Partners asking us to price something — prepare a quotation or decline with a reason.', icon: 'file-text', href: '/quotation-requests', section: 'Partners', order: 3, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  { key: 'site-visits', label: 'Site Visit Report', desc: 'Register a visit and keep logging project updates over time.', icon: 'map-pin', href: '/site-visits', section: 'Sales', order: 4, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  // Interior & Modular Design (Phase 1) — its OWN section, not Sales. The two
  // tiles were first seeded under Sales because designs hang off a Sales
  // project, but that is a data link, not a home: the catalogue (modules,
  // boards, laminates, edge bands, price lists) is a standalone master that
  // has nothing to do with the pipeline, and burying both among 13 Sales
  // tiles made the module invisible. Same split already made for Partners
  // and Support (see PARTNERS_RESECTION / SUPPORT_RESECTION_KEY below).
  // Access is unchanged — designs: anyone in Sales who can see the project;
  // catalogue: read by all, edited by admins (lib/imd/access.ts enforces it).
  { key: 'interior-design', label: 'Interior Designs', desc: 'Room-by-room modular designs on Sales projects, priced live into a BOQ, versions and quotation.', icon: 'package', href: '/interior/designs', section: 'Interior', order: 1, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  { key: 'interior-catalogue', label: 'Interior Catalogue', desc: 'Modules, boards, laminates, edge bands and price lists for interior quotes.', icon: 'database', href: '/interior/catalogue', section: 'Interior', order: 2, enabled: true, isCustom: false, visibleToRoles: PRIVILEGED_ROLES },
  // AI Client Acquisition (internal MVP, design Rev 3.6 §24). Roles mirror
  // lib/acquisition/access.ts — the API checks those itself; this only
  // decides who sees the tile. Nothing in this module sends messages.
  { key: 'ai-acquisition', label: 'AI Client Acquisition', desc: 'Research, qualify and match target companies to our products, draft pitches for approval, and hand them to the CRM.', icon: 'target', href: '/acquisition', section: 'Sales', order: 5, enabled: true, isCustom: false, visibleToRoles: ['superadmin', 'admin', 'manager', 'user', 'marketing'] },
  { key: 'leads', label: 'Lead Capture / Inquiry', desc: 'Scan a business card at an event, or bulk-import from CSV or multiple photos, and qualify each lead on the spot.', icon: 'contact', href: '/leads', section: 'Sales', order: 6, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  { key: 'demo-schedule', label: 'Demo Schedule', desc: 'Request and approve product demos.', icon: 'monitor', href: '/demo-schedule', section: 'Sales', order: 7, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  // Read-only directory derived from Projects (+ their Quotations) —
  // deliberately visible to the same broad audience as the rest of Sales,
  // not narrowed to admins, per the request that it be visible to everyone.
  // Won work and what it is billable at. Visible to the same roles as the
  // pipeline modules, because WHAT each person sees is decided by
  // resolveVisibilityScope inside lib/billingStore.ts — own deals for a
  // salesperson, the whole team for a manager — rather than by role here. A
  // narrower role list would lock salespeople out of their own figures.
  { key: 'billing', label: 'Billing', desc: 'Won deals and approved quotations — what is billable, what has a purchase order, and what nobody has priced yet.', icon: 'receipt-indian-rupee', href: '/billing', section: 'Sales', order: 9, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  { key: 'client-master', label: 'Client Master', desc: "Every client across your projects, their contact details, and who's handling which product for them.", icon: 'users', href: '/clients', section: 'Sales', order: 8, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  // Visible to every TMS role too (not just ALL_ROLES) — HR Dashboard,
  // Travel Schedule, and Reimbursement apply to technical-manager/team-lead/
  // technician accounts just as much as everyone else.
  { key: 'travel-schedule', label: 'Travel Schedule', desc: 'Log rep travel for client visits.', icon: 'car', href: '/travel-schedule', section: 'HR', order: 6, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  { key: 'reimbursement', label: 'Reimbursement', desc: 'Submit and track expense reimbursement bills.', icon: 'receipt-indian-rupee', href: '/reimbursement', section: 'HR', order: 3, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  { key: 'admin-expenses', label: 'Admin Expenses', desc: 'Add hotel & ticket expenses split across employees.', icon: 'briefcase', href: '/admin-expenses', section: 'HR', order: 4, enabled: true, isCustom: false, visibleToRoles: ['superadmin', 'admin', 'hr'] },
  // HR + Admin + Super Admin — see HR_RESTRICTED_KEYS above, which is what
  // actually keeps the generic 'manager' role out (this list alone wouldn't).
  { key: 'office-operation-expenses', label: 'Office Operation Expenses', desc: 'HR/Admin office operating spend — office, electricity, guest, director, salary, and pantry expenses.', icon: 'receipt-indian-rupee', href: '/office-operation-expenses', section: 'HR', order: 2, enabled: true, isCustom: false, visibleToRoles: HR_MODULE_ROLES },
  // Accounts Payment Queue — one centralized workspace aggregating every
  // payment-required record across Reimbursement, Admin Expenses, Office
  // Operation Expenses, and TMS BOM Requests/Travel Schedule. 'accounts' is
  // the Accounts team's own role; privileged roles keep oversight access.
  { key: 'accounts-payments', label: 'Payments', desc: 'Every pending, on-hold, and completed payment across every module — the Accounts team\'s single payment queue.', icon: 'receipt-indian-rupee', href: '/accounts/payments', section: 'Accounts', order: 0, enabled: true, isCustom: false, visibleToRoles: ACCOUNTS_MODULE_ROLES },
  // HR operational task engine — HR_RESTRICTED_KEYS keeps these HR + Admin +
  // Super Admin only (not every department's generic 'manager' role).
  { key: 'hr-employees', label: 'Employees', desc: 'Active employee directory.', icon: 'users', href: '/hr/employees', section: 'HR', order: 1, enabled: true, isCustom: false, visibleToRoles: HR_MODULE_ROLES },
  { key: 'hr-reports', label: 'HR Expense Report', desc: 'Reimbursement, admin expense, and office operation spend by period, employee, or department.', icon: 'file-text', href: '/hr/reports', section: 'HR', order: 5, enabled: true, isCustom: false, visibleToRoles: HR_MODULE_ROLES },
  // Managers / department heads / admins nominate; the HR Manager approves.
  // ALL_ROLES because the real gate is MANAGER_GATED_KEYS (a department head
  // may hold any role) — see lib/appreciationAccess.ts for the exact rule.
  { key: 'hr-appreciation', label: 'Employee Appreciation', desc: 'Managers recognise great work in their team; HR reviews and approves before it is announced.', icon: 'award', href: '/hr/appreciation', section: 'HR', order: 7, enabled: true, isCustom: false, visibleToRoles: ALL_ROLES },
  // Asset Management — admins, the HR Manager, and the asset handlers an
  // admin names (with the employees each may handle). visibleToRoles is not
  // what decides it: the key is answered by lib/assetAccess.ts, below.
  { key: 'hr-assets', label: 'Assets Management', desc: 'Issue company assets to employees, track replacements and returns, and export the employee-wise asset report.', icon: 'package', href: '/hr/assets', section: 'HR', order: 10, enabled: true, isCustom: false, visibleToRoles: HR_MODULE_ROLES },
  // HR → Hiring (AI-assisted recruitment). visibleToRoles is not what decides
  // it: the key is answered by lib/hiring/access.ts — HR, admins, department
  // managers (their own jobs) and assigned interviewers (their candidates).
  { key: 'hr-hiring', label: 'Hiring', desc: 'Jobs, careers page and website applications, AI resume matching, candidate pipeline, interviews and hiring decisions.', icon: 'user-search', href: '/hr/hiring', section: 'HR', order: 11, enabled: true, isCustom: false, visibleToRoles: HR_MODULE_ROLES },
  { key: 'hr-festivals', label: 'Festival Greetings', desc: 'Manage the Indian festival calendar used for company-wide greeting emails and notifications.', icon: 'party-popper', href: '/hr/festivals', section: 'HR', order: 8, enabled: true, isCustom: false, visibleToRoles: HR_MODULE_ROLES },
  // Everyone may browse the celebration wall — write access (add a
  // subfolder, upload a photo/video, delete) is gated separately in the API
  // routes themselves by isHrManager (lib/hrAccess.ts), same "HR Manager
  // only" definition Reimbursement's HR-decide routes already use. ALL_ROLES
  // here, deliberately NOT HR_MODULE_ROLES/HR_RESTRICTED_KEYS — this is the
  // one HR module meant for the whole company to view, not just HR/Admin.
  { key: 'hr-celebrations', label: 'Company Celebration', desc: 'Birthdays, anniversaries, events, festivals and company moments — photos and videos curated by HR.', icon: 'cake', href: '/hr/celebrations', section: 'HR', order: 9, enabled: true, isCustom: false, visibleToRoles: ALL_ROLES },
  // Everyone's unified task inbox — admin- and HR-assigned tasks alike.
  // SALES_ROLES_WITH_TMS, not ALL_ROLES: a technical-manager/team-lead/
  // technician can be assigned tasks like anyone else, and with ALL_ROLES
  // they had no nav entry to find them (a technical manager who's a
  // department manager still saw Team Tasks via MANAGER_GATED_KEYS, but not
  // their own inbox).
  { key: 'my-tasks', label: 'My Tasks', desc: 'Tasks assigned to you, from any module.', icon: 'check-square', href: '/my-tasks', section: 'Workspace', order: 0, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  // Generalizes HR Tasks' "manager assigns only within their own department"
  // pattern to every department, not just HR — a recognized manager of ANY
  // department (Department.managerIds, not tied to any one role — technical
  // managers, Sales/Accounts/etc. managers are never all one shared role) can
  // assign work within their own department here. visibleToRoles is
  // deliberately ALL_ROLES: the real gate is MANAGER_GATED_KEYS below, which
  // requires isPrivileged or actual department-manager membership regardless
  // of role, since no static role list can express "manager of some
  // department" the way it can for a single fixed role like HR's.
  { key: 'team-tasks', label: 'Team Tasks', desc: 'Assign and track tasks within your own department.', icon: 'clipboard-list', href: '/team-tasks', section: 'Workspace', order: 1, enabled: true, isCustom: false, visibleToRoles: ALL_ROLES },
  // Daily Report Management — four tiles, one per audience, all pointing at
  // the same module:
  //   daily-report        Workspace  -> the employee's own report (everyone)
  //   team-daily-reports  Reports    -> a manager's team view (MANAGER_GATED_KEYS)
  //   hr-daily-reports    HR         -> leave claims + warnings (HR_RESTRICTED_KEYS)
  //   daily-report-config Administration -> templates, deadlines, scheduler
  //
  // SALES_ROLES_WITH_TMS for the employee tile, not ALL_ROLES: a
  // technical-manager/team-lead/technician files a daily report like anyone
  // else, and with ALL_ROLES they would have no nav entry to find it — the
  // same gap My Tasks and Existing Quotations each had to be widened for.
  { key: 'daily-report', label: 'Daily Report', desc: 'File your daily activity report, claim leave for a day you were away, and — if you manage a team — see who has filed.', icon: 'clipboard-list', href: '/daily-reports', section: 'Workspace', order: 3, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  // visibleToRoles is deliberately ALL_ROLES; the real gate is
  // MANAGER_GATED_KEYS above, which requires isPrivileged or actual
  // department-manager membership regardless of role.
  { key: 'team-daily-reports', label: 'Team Daily Reports', desc: 'Who filed, who filed late, and who is missing — by date and department. Review a report, or file one on an employee\u2019s behalf.', icon: 'clipboard-list', href: '/daily-reports/team', section: 'Reports', order: 4, enabled: true, isCustom: false, visibleToRoles: ALL_ROLES },
  { key: 'hr-daily-reports', label: 'Daily Report Review', desc: 'Approve or reject leave claims, and review or waive missed-report warnings.', icon: 'shield', href: '/hr/daily-reports', section: 'HR', order: 7, enabled: true, isCustom: false, visibleToRoles: HR_MODULE_ROLES },
  // Narrower than PRIVILEGED_ROLES (excludes the generic 'manager'), same
  // restriction 'audit-log' and 'meta-lead-integration' already use: this
  // page arms a job that emails the whole company and decides who gets
  // warned. See canAccessDailyReportConfig in lib/dailyReportAccess.ts, which
  // is what actually enforces it.
  { key: 'daily-report-config', label: 'Daily Report Configuration', desc: 'Department report formats, working days, deadlines, reminders, warning thresholds, and the reminder scheduler.', icon: 'settings', href: '/admin/daily-report-config', section: 'Administration', order: 12, enabled: true, isCustom: false, visibleToRoles: ['superadmin', 'admin'] },
  { key: 'backoffice', label: 'Back Office Operations', desc: 'Delivery Challans — prepare, dispatch, verify returns, close.', icon: 'package', href: '/backoffice', section: 'Operations', order: 1, enabled: true, isCustom: false, visibleToRoles: ['backoffice', 'admin', 'superadmin', 'manager'] },
  { key: 'marketing-requests', label: 'Marketing Requests', desc: 'Request marketing support — brochures, banners, social posts, and more — and track delivery timelines.', icon: 'megaphone', href: '/marketing-requests', section: 'Marketing', order: 1, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  // Deliberately visible to EVERY role, including the TMS ones: the whole
  // point of the library is that anyone can find a datasheet or case study
  // without being given access to the Drive folder it lives in. Syncing and
  // editing descriptions are gated separately, at the API, by Marketing.
  { key: 'materials', label: 'Materials', desc: 'Datasheets, case studies, brochures, presentations and certificates — the shared marketing library, synced from Drive.', icon: 'library', href: '/materials', section: 'Marketing', order: 2, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  // ---- Partner Portal: the INTERNAL half (staff-facing) ----
  // Ordinary modules with ordinary role lists. Partner Management sits in
  // Sales because creating and owning a partner relationship is sales work;
  // Technical Support gets its own section since it serves after-sales, not
  // the pipeline.
  // order: 10, not 9 — 9 was this tile's original seed value, freed up for
  // the new 'billing' tile above. See the reconcile loop's matching guard
  // for why an already-seeded row still ends up at 10 too.
  { key: 'partners', label: 'Partner Management', desc: 'Channel partners, distributors and dealers — accounts, access, assigned relationship manager, and everything they have submitted.', icon: 'share-2', href: '/admin/partners', section: 'Partners', order: 1, enabled: true, isCustom: false, visibleToRoles: PARTNER_INTERNAL_ROLES },
  { key: 'partner-analytics', label: 'Partner Analytics', desc: 'Compare partner performance — submissions, conversion, demos and won business.', icon: 'bar-chart', href: '/admin/partners/analytics', section: 'Partners', order: 4, enabled: true, isCustom: false, visibleToRoles: PARTNER_INTERNAL_ROLES },
  // Granted by INVOLVEMENT, not by role — visibleToRoles is bypassed for
  // this key entirely (see isPartnerWorkspaceModule in listVisibleModules).
  // The list is kept to the admin tier only so that if the involvement
  // branch were ever removed, this tile fails closed rather than appearing
  // for every 'user' account.
  //
  // Separate from 'partners' above on purpose: that one is the org-wide
  // administrative view under /admin, this is a salesperson's own book of
  // partners outside it. Same records, different question — "every partner
  // we have" versus "the partners I brought in".
  { key: PARTNER_WORKSPACE_MODULE_KEY, label: 'Partner', desc: 'Your partners — onboarding documents to approve, and everything they have submitted.', icon: 'handshake', href: '/partners', section: 'Partners', order: 2, enabled: true, isCustom: false, visibleToRoles: ['superadmin', 'admin'] },
  // Vendor / partner company assessment with a VP/GM Sales -> Finance -> MD
  // approval chain. Anyone may submit; who sees what is decided in
  // lib/vendorAssessmentAccess.ts.
  // Regular customer PO register — order, delivery, dispatch and invoice in
  // one shared list, exported in the "Regular PO Register" sheet format.
  // Separate from /po (project-linked POs and their payments).
  { key: 'po-register', label: 'PO Register', desc: 'Regular customer POs — order, delivery date, dispatch and invoice tracked in one register, exportable to Excel.', icon: 'clipboard-list', href: '/po-register', section: 'Operations', order: 2, enabled: true, isCustom: false, visibleToRoles: ALL_ROLES },
  { key: 'vendor-assessment', label: 'Vendor Assessment', desc: 'Assess a new vendor or partner company — contacts, relation, agreements — and route it through VP/GM Sales, Finance and MD approval.', icon: 'building', href: '/vendor-assessment', section: 'Sales', order: 12, enabled: true, isCustom: false, visibleToRoles: ALL_ROLES },
  { key: 'support-tickets', label: 'Technical Support', desc: 'After-sales support tickets — triage, assignment, SLA tracking, and resolution.', icon: 'inbox', href: '/support', section: 'Support', order: 1, enabled: true, isCustom: false, visibleToRoles: [...PARTNER_INTERNAL_ROLES, 'technical-manager', 'team-lead', 'engineer', 'technician'] },

  // ---- Partner Portal: the PARTNER half (external-facing) ----
  // visibleToRoles names the partner roles for completeness, but it is NOT
  // what grants access: PARTNER_RESTRICTED_KEYS routes these keys through a
  // partnerId check instead (see isModuleAccessAllowed). Shipped `enabled`
  // so the portal is usable as soon as a partner account exists; Module
  // Manager can switch any tile off.
  { key: 'partner-dashboard', label: 'Dashboard', desc: 'Your submissions, demos, quotations and support at a glance.', icon: 'layout-dashboard', href: '/partner', section: PARTNER_SECTION, order: 1, enabled: true, isCustom: false, visibleToRoles: [...PARTNER_ROLE_KEYS] },
  { key: 'partner-profile', label: 'Company Profile', desc: 'PAN number, bank details and website on file for your company.', icon: 'building', href: '/partner/profile', section: PARTNER_SECTION, order: 2, enabled: true, isCustom: false, visibleToRoles: [...PARTNER_ROLE_KEYS] },
  // Partner Admin only, so a Partner User never sees a tile that would 403.
  // Icon 'user' rather than 'users': only keys present in
  // MODULE_ICON_REGISTRY render, and 'users' is not one of them.
  { key: 'partner-team', label: 'Team Logins', desc: 'Create and manage portal logins for your own colleagues.', icon: 'user', href: '/partner/team', section: PARTNER_SECTION, order: 3, enabled: true, isCustom: false, visibleToRoles: ['partner-admin'] },
  { key: 'partner-projects', label: 'My Leads / Projects', desc: 'Submit a new opportunity and track every one you have sent us.', icon: 'folder-kanban', href: '/partner/projects', section: PARTNER_SALES_SECTION, order: 1, enabled: true, isCustom: false, visibleToRoles: [...PARTNER_ROLE_KEYS] },
  { key: 'partner-quotations', label: 'Quotations', desc: 'Quotations shared with you, with their versions and validity.', icon: 'file-text', href: '/partner/quotations', section: PARTNER_SALES_SECTION, order: 2, enabled: true, isCustom: false, visibleToRoles: [...PARTNER_ROLE_KEYS] },
  { key: 'partner-demos', label: 'Demo Requests', desc: 'Request a product demonstration for your customer and follow it to completion.', icon: 'monitor', href: '/partner/demos', section: PARTNER_SALES_SECTION, order: 3, enabled: true, isCustom: false, visibleToRoles: [...PARTNER_ROLE_KEYS] },
  { key: 'partner-support', label: 'Technical Support', desc: 'Raise and track after-sales support tickets.', icon: 'inbox', href: '/partner/support', section: PARTNER_SUPPORT_SECTION, order: 1, enabled: true, isCustom: false, visibleToRoles: [...PARTNER_ROLE_KEYS] },
  { key: 'partner-materials', label: 'Marketing Materials', desc: 'Brochures, datasheets, case studies and presentations published for partners.', icon: 'library', href: '/partner/materials', section: PARTNER_MARKETING_SECTION, order: 1, enabled: true, isCustom: false, visibleToRoles: [...PARTNER_ROLE_KEYS] },
  { key: 'partner-marketing-requests', label: 'Marketing Requests', desc: 'Ask our marketing team for collateral and track it to delivery.', icon: 'megaphone', href: '/partner/marketing-requests', section: PARTNER_MARKETING_SECTION, order: 2, enabled: true, isCustom: false, visibleToRoles: [...PARTNER_ROLE_KEYS] },

  { key: 'user-management', label: 'User Management', desc: 'Create and manage login accounts, roles, and access.', icon: 'user', href: '/admin/users', section: 'Administration', order: 1, enabled: true, isCustom: false, visibleToRoles: PRIVILEGED_ROLES },
  { key: 'role-management', label: 'Role Management', desc: 'What each role can see and do across the platform.', icon: 'shield', href: '/admin/roles', section: 'Administration', order: 2, enabled: true, isCustom: false, visibleToRoles: PRIVILEGED_ROLES },
  { key: 'department-master', label: 'Department Master', desc: 'Departments used across user profiles.', icon: 'building', href: '/admin/departments', section: 'Administration', order: 3, enabled: true, isCustom: false, visibleToRoles: PRIVILEGED_ROLES },
  { key: 'performance-review', label: 'Performance Review', desc: 'A full performance dashboard for one employee at a time — CRM, sales, projects, and activity history.', icon: 'bar-chart', href: '/admin/performance-review', section: 'Reports', order: 1, enabled: true, isCustom: false, visibleToRoles: PRIVILEGED_ROLES },
  // Sales/GEM-Sales department managers without a globally-privileged role
  // pass canManageTargets (lib/targetAccess.ts) at the page/API level even
  // though they won't see this nav tile (visibleToRoles has no "manages
  // department X" predicate) — same known gap as performance-review/
  // user-management above, not silently different here.
  { key: 'targets', label: 'Target Details', desc: 'Sales targets vs achievement, by employee and period.', icon: 'target', href: '/targets', section: 'Reports', order: 3, enabled: true, isCustom: false, visibleToRoles: PRIVILEGED_ROLES },
  { key: 'analytics', label: 'Analytics', desc: 'Quotation, project, and pipeline performance at a glance.', icon: 'trending-up', href: '/analytics', section: 'Reports', order: 2, enabled: true, isCustom: false, visibleToRoles: ALL_ROLES_NO_HR },
  { key: 'audit-log', label: 'Audit Log', desc: 'Every status-changing action across the Back Office workflow.', icon: 'clock', href: '/admin/audit-log', section: 'Administration', order: 4, enabled: true, isCustom: false, visibleToRoles: ['superadmin'] },
  // product-catalog-overrides absorbed as a second tab on this same page —
  // see ABSORBED_INTO_MERGED_PAGE; key/visibleToRoles unchanged so each tab's
  // own permission data is untouched.
  { key: 'product-master', label: 'Products', desc: 'Manage quotation products, and rename or reprice any AV, Robotics, AI Analytics & VisitIQ catalog item.', icon: 'tag', href: '/admin/products', section: 'Administration', order: 5, enabled: true, isCustom: false, visibleToRoles: PRIVILEGED_ROLES },
  { key: 'product-catalog-overrides', label: 'Product Catalog', desc: 'Rename or reprice any AV, Robotics, AI Analytics & VisitIQ product used in quotations.', icon: 'dollar-sign', href: '/admin/product-catalog', section: 'Administration', order: 6, enabled: true, isCustom: false, visibleToRoles: PRIVILEGED_ROLES },
  { key: 'app-settings', label: 'Application Settings', desc: 'Company details, tax, terms, and numbering.', icon: 'settings', href: '/admin/settings', section: 'Administration', order: 7, enabled: true, isCustom: false, visibleToRoles: PRIVILEGED_ROLES },
  { key: 'module-manager', label: 'Module Manager', desc: 'Enable, disable, rename, and reorder every module.', icon: 'puzzle', href: '/admin/modules', section: 'Administration', order: 8, enabled: true, isCustom: false, visibleToRoles: PRIVILEGED_ROLES },
  { key: 'custom-modules', label: 'Custom Module Builder', desc: 'Create new business modules without writing code.', icon: 'wrench', href: '/admin/custom-modules', section: 'Administration', order: 9, enabled: true, isCustom: false, visibleToRoles: PRIVILEGED_ROLES },
  // Requests to NANTA TECH for functionality built for this organization
  // (docs/enterprise-saas-audit.md §5.2) — proposals, approvals, delivery.
  { key: 'customization-requests', label: 'Customization Requests', desc: 'Ask NANTA TECH for features built for your organization, review proposals and accept deliveries.', icon: 'clipboard-list', href: '/admin/customizations', section: 'Administration', order: 10, enabled: true, isCustom: false, visibleToRoles: PRIVILEGED_ROLES },
  // Invoices from NANTA TECH and payment receipts, read-only
  // (docs/enterprise-saas-audit.md §16). Super Admin only — the pages enforce the same.
  { key: 'billing-settings', label: 'MatrixIQ Subscription', desc: 'Your invoices from NANTA TECH, what is outstanding, and payment receipts.', icon: 'receipt-indian-rupee', href: '/settings/billing', section: 'Administration', order: 10, enabled: true, isCustom: false, visibleToRoles: ['superadmin'] },
  { key: 'employee-exit', label: 'Employee Exit', desc: "Reassign a departing employee's projects, tasks, leads, and quotations.", icon: 'log-out', href: '/employee-exit', section: 'Administration', order: 11, enabled: true, isCustom: false, visibleToRoles: PRIVILEGED_ROLES },
  // Upgraded from "Assign Task" into the full Task Planner (Board/List/
  // Calendar/People/Reports) — key stays 'admin-task-assignment' on purpose
  // (see the TASK_PLANNER_MIGRATION_KEY reconciliation below): every
  // isModuleActionAllowed(viewer, 'admin-task-assignment', ...) call site and
  // any Module Manager customization of this row survive the rename.
  // Lives under Workspace, next to My Tasks and Team Tasks — planning work is
  // the same daily job as doing it, not an administration setting. The key,
  // href and visibleToRoles are deliberately unchanged: the key is referenced
  // by isModuleActionAllowed call sites, and who may open it is a separate
  // question from where it is listed.
  { key: 'admin-task-assignment', label: 'Task Planner', desc: 'Plan, assign and track work across departments and employees.', icon: 'kanban-square', href: '/admin/task-planner', section: 'Workspace', order: 2, enabled: true, isCustom: false, visibleToRoles: SALES_ROLES_WITH_TMS },
  // Narrower than PRIVILEGED_ROLES (excludes 'manager') — Meta credentials
  // and lead-routing rules are Admin/Super Admin only, same restriction
  // 'audit-log' already uses. See lib/metaConfig.ts.
  // Restore or permanently delete soft-deleted records (lib/trashRules.ts).
  // Admin / Super Admin only, same narrower-than-PRIVILEGED_ROLES list the
  // page and its APIs enforce (TRASH_ROLES).
  { key: 'trash', label: 'Trash', desc: 'Deleted records — restore them, or delete them permanently.', icon: 'trash', href: '/admin/trash', section: 'Administration', order: 13, enabled: true, isCustom: false, visibleToRoles: ['superadmin', 'admin'] },
  { key: 'meta-lead-integration', label: 'Meta Lead Integration', desc: 'Connect Facebook & Instagram Lead Ads to Lead Capture / Inquiry.', icon: 'share-2', href: '/admin/meta-integration', section: 'Administration', order: 10, enabled: true, isCustom: false, visibleToRoles: ['superadmin', 'admin'] },

  // TMS (Technical Management System) — Robotics/AI/AV/R&D-only, see
  // lib/tmsAccess.ts. visibleToRoles covers the 4 TMS roles + privileged
  // roles (who bypass the department gate below); visibleToDepartments is
  // the department gate itself, checked by departmentAllowsModule().
  // tms-dashboard absorbed into this page — its project-stat tiles now sit
  // above this table (components/TmsProjectsView.tsx), and its task/BOM/
  // procurement content moved onto those modules' own pages. See
  // ABSORBED_INTO_MERGED_PAGE. Took over tms-dashboard's old order (1) and
  // icon; key/visibleToRoles unchanged so this row's own permission data is
  // untouched.
  { key: 'tms-projects', label: 'Technical Projects', desc: 'Every technical project — status, team and progress. Open a project for its tasks, BOM requests, procurement and activity.', icon: 'layout-dashboard', href: '/tms/projects', section: 'TMS', order: 1, enabled: true, isCustom: false, visibleToRoles: TMS_ALL_ROLES, visibleToDepartments: TMS_DEPARTMENT_LIST },
  { key: 'tms-dashboard', label: 'TMS Dashboard', desc: 'Project, task, BOM, and procurement overview for the Technical Team.', icon: 'layout-dashboard', href: '/tms', section: 'TMS', order: 2, enabled: true, isCustom: false, visibleToRoles: TMS_ALL_ROLES, visibleToDepartments: TMS_DEPARTMENT_LIST },
  { key: 'tms-tasks', label: 'Technical Tasks', desc: 'Day-by-day task tracking with a Daily Task View.', icon: 'clipboard-list', href: '/tms/tasks', section: 'TMS', order: 3, enabled: true, isCustom: false, visibleToRoles: TMS_ALL_ROLES, visibleToDepartments: TMS_DEPARTMENT_LIST },
  { key: 'tms-bom-requests', label: 'BOM Request', desc: 'Bill of materials requests, review, and approval.', icon: 'list', href: '/tms/bom-requests', section: 'TMS', order: 4, enabled: true, isCustom: false, visibleToRoles: TMS_ALL_ROLES, visibleToDepartments: TMS_DEPARTMENT_LIST },
  { key: 'tms-procurement', label: 'Procurement', desc: 'Purchase and delivery tracking from approved BOM requests.', icon: 'shopping-cart', href: '/tms/procurement', section: 'TMS', order: 5, enabled: true, isCustom: false, visibleToRoles: TMS_ALL_ROLES.filter((r) => r !== 'technician'), visibleToDepartments: TMS_DEPARTMENT_LIST },
  // href repointed to the merged /tms/team page (Users + Tab Access as two
  // tabs — see ABSORBED_INTO_MERGED_PAGE above); key/visibleToRoles unchanged
  // so this row's own permission data is untouched.
  { key: 'tms-users', label: 'Users & Tab Access', desc: 'Manage technical team accounts, and which TMS roles can view, create, edit, delete, approve, or manage each tab.', icon: 'user', href: '/tms/team', section: 'TMS', order: 6, enabled: true, isCustom: false, visibleToRoles: TMS_MANAGER_ONLY_ROLES, visibleToDepartments: TMS_DEPARTMENT_LIST },
  { key: 'tms-tab-access', label: 'Tab Access', desc: 'Configure which TMS roles can view, create, edit, delete, approve, or manage each TMS tab.', icon: 'shield', href: '/tms/tab-access', section: 'TMS', order: 7, enabled: true, isCustom: false, visibleToRoles: TMS_MANAGER_ONLY_ROLES, visibleToDepartments: TMS_DEPARTMENT_LIST },
  // The Sales side's own window into TMS — NOT 'tms-'-prefixed on purpose:
  // isModuleAccessAllowed special-cases any key.startsWith('tms') through
  // TMS_OVERSIGHT_ROLES/department gating, which is exactly the TMS-STAFF
  // model this module must stay outside of. No visibleToDepartments either,
  // for the same reason — a sales account is never in Robotics/AI/AV. WHAT
  // each viewer actually sees (their own sold projects, or their team's) is
  // decided by lib/tmsSalesVisibility.ts's resolveVisibilityScope-based
  // scoping, same "role here is just who CAN open the page" shape as
  // 'billing' above.
  // SALES-SIDE ROLES ONLY. This tile used to carry SALES_ROLES_WITH_TMS_NO_HR
  // — i.e. the TMS role keys too — so a technician, team lead or technical
  // manager saw a "My Sold Projects" tile that, by construction, could only
  // ever be empty for them: they never sell, so no project is ever tied to
  // their username. Their equivalent is 'tms-completed-projects' below, which
  // shows the delivery record rather than a sales attribution.
  { key: 'my-sold-projects', label: 'My Sold Projects', desc: 'Read-only TMS status for projects you sold — or your team’s, if you manage Sales.', icon: 'layout-dashboard', href: '/tms/my-sold-projects', section: 'TMS', order: 8, enabled: true, isCustom: false, visibleToRoles: ALL_ROLES_NO_HR },
  // The technical counterpart: every project the team actually delivered,
  // with the Completion & Handover record captured at closing. 'tms-'-prefixed
  // (unlike 'my-sold-projects' right above) precisely BECAUSE it wants the
  // TMS-staff gating — department list and TMS role tiers — that
  // isModuleAccessAllowed applies to any key starting with 'tms'.
  { key: 'tms-completed-projects', label: 'Completed Projects', desc: 'Every technical project delivered and handed over — products, installation, warranty, serial numbers and handover contacts.', icon: 'package-check', href: '/tms/completed-projects', section: 'TMS', order: 9, enabled: true, isCustom: false, visibleToRoles: TMS_ALL_ROLES, visibleToDepartments: TMS_DEPARTMENT_LIST },
  { key: 'tms-projects-workspace', label: 'Projects', desc: 'Project workspaces with tasks, Kanban board, list, timeline, team and activity (demo data kept in this browser).', icon: 'folder-kanban', href: '/tms/workspace', section: 'TMS', order: 10, enabled: false, isCustom: false, visibleToRoles: TMS_ALL_ROLES, visibleToDepartments: TMS_DEPARTMENT_LIST },
  // CRM – Sales Workspace: a browser-only demo, its own Module Master module
  // ('salesCrm'), seeded switched off — the Platform turns it on per organization.
  { key: 'crm-dashboard', label: 'CRM - Dashboard', desc: 'Sales overview: KPIs, revenue, pipeline summary, upcoming activities and recent records. (demo data kept in this browser)', icon: 'layout-dashboard', href: '/crm', section: 'CRM', order: 1, enabled: false, isCustom: false, visibleToRoles: ALL_ROLES_NO_HR },
  { key: 'crm-leads', label: 'CRM - Leads', desc: 'Leads with source, status, owner, score and conversion to contact, account and deal. (demo data kept in this browser)', icon: 'user-search', href: '/crm/leads', section: 'CRM', order: 2, enabled: false, isCustom: false, visibleToRoles: ALL_ROLES_NO_HR },
  { key: 'crm-contacts', label: 'CRM - Contacts', desc: 'Contact directory linked to accounts, with communication history. (demo data kept in this browser)', icon: 'contact', href: '/crm/contacts', section: 'CRM', order: 3, enabled: false, isCustom: false, visibleToRoles: ALL_ROLES_NO_HR },
  { key: 'crm-accounts', label: 'CRM - Accounts', desc: 'Companies and customers with their contacts, deals and owner. (demo data kept in this browser)', icon: 'building', href: '/crm/accounts', section: 'CRM', order: 4, enabled: false, isCustom: false, visibleToRoles: ALL_ROLES_NO_HR },
  { key: 'crm-deals', label: 'CRM - Deals', desc: 'Sales opportunities: amount, stage, probability, closing date and owner. (demo data kept in this browser)', icon: 'handshake', href: '/crm/deals', section: 'CRM', order: 5, enabled: false, isCustom: false, visibleToRoles: ALL_ROLES_NO_HR },
  { key: 'crm-activities', label: 'CRM - Activities', desc: 'Tasks, calls, meetings and follow-ups linked to CRM records. (demo data kept in this browser)', icon: 'check-square', href: '/crm/activities', section: 'CRM', order: 6, enabled: false, isCustom: false, visibleToRoles: ALL_ROLES_NO_HR },
  { key: 'crm-pipeline', label: 'CRM - Sales Pipeline', desc: 'Drag-and-drop deal pipeline by stage with pipeline value and expected revenue. (demo data kept in this browser)', icon: 'kanban-square', href: '/crm/pipeline', section: 'CRM', order: 7, enabled: false, isCustom: false, visibleToRoles: ALL_ROLES_NO_HR },
  { key: 'crm-campaigns', label: 'CRM - Campaigns', desc: 'Campaigns with budget, audience, status and performance. (demo data kept in this browser)', icon: 'megaphone', href: '/crm/campaigns', section: 'CRM', order: 8, enabled: false, isCustom: false, visibleToRoles: ALL_ROLES_NO_HR },
  { key: 'crm-reports', label: 'CRM - Reports', desc: 'Lead, sales performance, conversion and revenue reports. (demo data kept in this browser)', icon: 'bar-chart', href: '/crm/reports', section: 'CRM', order: 9, enabled: false, isCustom: false, visibleToRoles: ALL_ROLES_NO_HR },
  { key: 'crm-settings', label: 'CRM - Settings', desc: 'CRM preferences: lead sources, statuses, deal stages and other options. (demo data kept in this browser)', icon: 'settings', href: '/crm/settings', section: 'CRM', order: 10, enabled: false, isCustom: false, visibleToRoles: PRIVILEGED_ROLES }
];

// Icon values above changed from free-typed emoji to curated icon keys
// (lib/icons.tsx's MODULE_ICON_REGISTRY) as part of the enterprise UI
// refinement — forced onto any already-seeded row whose icon still matches
// the OLD emoji default, same don't-clobber-an-admin-edit guard as
// FORCED_RELABELS (an admin who already picked their own icon keeps it).
const OLD_DEFAULT_ICONS: Record<string, string> = {
  projects: '📁',
  quotation: '🧾',
  'my-quotations': '📋',
  'site-visits': '📍',
  leads: '📇',
  'demo-schedule': '🖥️',
  'travel-schedule': '🚗',
  backoffice: '📦',
  'marketing-requests': '📣',
  'user-management': '👤',
  'role-management': '🛡️',
  'department-master': '🏢',
  'performance-review': '📊',
  analytics: '📈',
  'audit-log': '🕒',
  'product-master': '🏷️',
  'product-catalog-overrides': '💲',
  'app-settings': '⚙️',
  'module-manager': '🧩',
  'custom-modules': '🛠️'
};
const FORCED_ICON_KEYS = new Set(Object.keys(OLD_DEFAULT_ICONS));
const NEW_DEFAULT_ICONS = new Map(SEED_MODULES.map((m) => [m.key, m.icon]));

// One-time forced relabels for built-in modules renamed in a later release
// (section 23: Quotation -> New Quotation, My Quotations -> Existing
// Quotations) — only applied if the stored label still matches the OLD
// default exactly, so an admin's own custom label is never overwritten.
const FORCED_RELABELS: Record<string, string> = {
  quotation: 'New Quotation',
  'my-quotations': 'Existing Quotations',
  leads: 'Lead Capture / Inquiry',
  // tms-tab-access absorbed into this module's page as a second tab — see
  // ABSORBED_INTO_MERGED_PAGE.
  'tms-users': 'Users & Tab Access',
  // product-catalog-overrides absorbed likewise.
  'product-master': 'Products',
  // tms-dashboard absorbed likewise.
  'tms-projects': 'TMS Dashboard',
  // 'Tasks' read the same as My Tasks / Task Planner in the sidebar.
  'tms-tasks': 'Technical Tasks'
};
const OLD_DEFAULT_LABELS: Record<string, string> = {
  quotation: 'Quotation',
  'my-quotations': 'My Quotations',
  leads: 'Lead Capture',
  'tms-users': 'Users',
  'product-master': 'Product Master',
  'tms-projects': 'Projects',
  'tms-tasks': 'Tasks'
};

// Second-stage relabel, chained on top of the one above: 'New Quotation' (the
// FORCED_RELABELS result) now also absorbs my-quotations as a tab, so it
// becomes 'Quotations'. Separate map/constant (not folded into
// FORCED_RELABELS above) because its OLD value is that first reconciliation's
// OUTPUT, not the original seed default — applying both in one pass would
// require sequencing that a flat Record can't express.
const SECOND_STAGE_RELABELS: Record<string, string> = { quotation: 'Quotations', 'tms-projects': 'Technical Projects' };
const OLD_STAGE_ONE_LABELS: Record<string, string> = { quotation: 'New Quotation', 'tms-projects': 'TMS Dashboard' };

// Modules whose tile/route no longer exists — CRM was merged into Projects
// (section 23); HR Settings was dropped outright; HR Dashboard's celebrations
// moved onto the main dashboard (components/CelebrationsSection.tsx). Strip
// them from any already-persisted config instead of leaving a dead tile
// pointing at a removed page.
// 'tms-workspace': TMS → Projects' first key, seeded switched on. It is now
// 'tms-projects-workspace', its own Module Master module, seeded OFF — the
// Platform turns it on per organization.
// 'infrastructure-settings': organizations no longer see infrastructure
// details; NANTA TECH manages it from the Platform.
const RETIRED_KEYS = new Set(['crm', 'hr-attendance', 'hr-leave', 'leave', 'hr-settings', 'hr-dashboard', 'hr-tasks', 'tms-workspace', 'infrastructure-settings']);

// The Dashboard section these modules used to be grouped under was literally
// named "CRM" — renamed to "Sales Pipeline" now that CRM itself is gone, so
// the section header on screen doesn't still say "CRM". Same
// don't-clobber-an-admin-edit guard as FORCED_RELABELS above.
const RESECTIONED_KEYS = new Set(['projects', 'quotation', 'my-quotations', 'site-visits', 'leads', 'demo-schedule', 'travel-schedule']);
const OLD_SECTION = 'CRM';
const NEW_SECTION = 'Sales Pipeline';

// "Sales Pipeline" was then shortened to "Sales" (section 24: collapsible
// category nav) so the sidebar/dashboard category button reads as a short,
// clickable label. Same don't-clobber-an-admin-edit guard.
const RESECTIONED_KEYS_V2 = new Set(['projects', 'quotation', 'my-quotations', 'site-visits', 'leads', 'demo-schedule', 'travel-schedule']);
const OLD_SECTION_V2 = 'Sales Pipeline';
const NEW_SECTION_V2 = 'Sales';

// Technical Support was seeded under "Operations", which in this app means
// Back Office — delivery challans, dispatch, material returns, owned by the
// 'backoffice' role. Support is owned by the technical roster
// (technical-manager / team-lead / engineer / technician) and deliberately
// excludes backoffice from its queue, so sitting the two under one heading
// implied a reporting line that does not exist. It gets its own section.
//
// Same don't-clobber-an-admin-edit guard as every reconciliation above: only
// moves a row still holding the seeded section.
const SUPPORT_RESECTION_KEY = 'support-tickets';
const OLD_SUPPORT_SECTION = 'Operations';

// Interior & Modular Design, lifted out of Sales into its own section.
const INTERIOR_RESECTION_KEYS = new Set(['interior-design', 'interior-catalogue']);
const OLD_INTERIOR_SECTION = 'Sales';
const NEW_INTERIOR_SECTION = 'Interior';
const NEW_SUPPORT_SECTION = 'Support';

// Audit Log tightened from "any privileged role" to Super Admin only —
// pre-launch security hardening. Only overwrites a row that still holds the
// exact old default, so an admin's own custom visibility edit (via Module
// Manager) is never clobbered.
const FORCED_VISIBILITY_KEYS = new Set(['audit-log']);
const OLD_VISIBILITY: UserRole[] = PRIVILEGED_ROLES;
const NEW_VISIBILITY: UserRole[] = ['superadmin'];

// TMS roles gained access to these 6 Sales-section modules (see
// SALES_ROLES_WITH_TMS above) — same don't-clobber-an-admin-edit guard: only
// overwrites a row still holding the exact old (pre-TMS-access) default.
const TMS_SALES_ACCESS_KEYS = new Set(['projects', 'quotation', 'site-visits', 'leads', 'demo-schedule', 'marketing-requests']);
// Literal snapshot, NOT `= ALL_ROLES` — same rule every other OLD_* array in
// this file is written to and says so ("so this 'old' snapshot can't silently
// drift if ALL_ROLES changes again later"). This one was still aliased, so
// adding 'sales-manager' to ALL_ROLES would have stopped it matching the
// stored pre-TMS default and silently disabled the reconciliation below on
// any deployment that had not run it yet.
const OLD_VISIBILITY_SALES: UserRole[] = ['superadmin', 'admin', 'manager', 'engineer', 'backoffice', 'user', 'marketing', 'accounts', 'hr'];
const NEW_VISIBILITY_SALES: UserRole[] = SALES_ROLES_WITH_TMS;

// TMS tightened from "any privileged role" (including the generic 'manager'
// — Sales, HR, Accounts, ...) to Admin/Super Admin only, see
// TMS_OVERSIGHT_ROLES above. Same don't-clobber-an-admin-edit guard.
const OLD_TMS_ALL_ROLES: UserRole[] = [...PRIVILEGED_ROLES, 'technical-manager', 'team-lead', 'engineer', 'technician'];
const OLD_TMS_MANAGER_ONLY_ROLES: UserRole[] = [...PRIVILEGED_ROLES, 'technical-manager'];
const OLD_TMS_PROCUREMENT_ROLES: UserRole[] = OLD_TMS_ALL_ROLES.filter((r) => r !== 'technician');
const TMS_ALL_ROLES_KEYS = new Set(['tms-dashboard', 'tms-projects', 'tms-tasks', 'tms-bom-requests']);
const TMS_MANAGER_ONLY_KEYS = new Set(['tms-users', 'tms-tab-access']);

// Marketing role added (lib/roleStore.ts) — every module already visible to
// the plain ALL_ROLES set, or its TMS-extended SALES_ROLES_WITH_TMS
// derivative, should show to Marketing too, same as it already does to
// 'user'/Sales. Literal arrays here (not `= ALL_ROLES`) so this "old"
// snapshot can't silently drift if ALL_ROLES changes again later. Same
// don't-clobber-an-admin-edit guard as every reconciliation above.
const OLD_ALL_ROLES_NO_MARKETING: UserRole[] = ['superadmin', 'admin', 'manager', 'technical', 'backoffice', 'user'];
const MARKETING_ALL_ROLES_KEYS = new Set(['my-quotations', 'travel-schedule', 'analytics']);
const OLD_SALES_ROLES_NO_MARKETING: UserRole[] = [...OLD_ALL_ROLES_NO_MARKETING, ...TMS_ROLE_KEYS];

// 'technical' role retired, merged into 'engineer' — every module already
// visible to 'technical' should now show to 'engineer' instead. Literal
// snapshot of the pre-merge ALL_ROLES (not `= ALL_ROLES`) so this can't
// drift if ALL_ROLES changes again later. Same don't-clobber-an-admin-edit
// guard as every reconciliation above. Covers both the plain-ALL_ROLES keys
// (TECHNICAL_MERGE_KEYS) and the TMS-extended SALES_ROLES_WITH_TMS keys
// (TMS_SALES_ACCESS_KEYS below) — the latter still functionally worked for
// 'engineer' even before this reconciliation (it's already in TMS_ROLE_KEYS,
// separately spread into that array), but the stored row itself needs the
// swap too, or a later ALL_ROLES-only role addition (e.g. Accounts) can
// never reach it through the ALL_ROLES portion of that array.
const OLD_ALL_ROLES_WITH_TECHNICAL: UserRole[] = ['superadmin', 'admin', 'manager', 'technical', 'backoffice', 'user', 'marketing'];
const TECHNICAL_MERGE_KEYS = new Set(['my-quotations', 'travel-schedule', 'analytics']);
const OLD_SALES_ROLES_WITH_TECHNICAL: UserRole[] = [...OLD_ALL_ROLES_WITH_TECHNICAL, ...TMS_ROLE_KEYS];

// Accounts role added (lib/roleStore.ts) — same reasoning as Marketing
// above: every module already visible to the plain ALL_ROLES set, or its
// TMS-extended SALES_ROLES_WITH_TMS derivative, should show to Accounts too.
// Literal snapshot of the pre-Accounts ALL_ROLES (not `= ALL_ROLES`), same
// don't-clobber-an-admin-edit guard as every reconciliation above.
const OLD_ALL_ROLES_NO_ACCOUNTS: UserRole[] = ['superadmin', 'admin', 'manager', 'engineer', 'backoffice', 'user', 'marketing'];
const ACCOUNTS_ALL_ROLES_KEYS = new Set(['my-quotations', 'travel-schedule', 'analytics']);
const OLD_SALES_ROLES_NO_ACCOUNTS: UserRole[] = [...OLD_ALL_ROLES_NO_ACCOUNTS, ...TMS_ROLE_KEYS];

// HR role added (lib/roleStore.ts) — same reasoning as Marketing/Accounts
// above. Literal snapshot of the pre-HR ALL_ROLES (not `= ALL_ROLES`), same
// don't-clobber-an-admin-edit guard as every reconciliation above.
const OLD_ALL_ROLES_NO_HR: UserRole[] = ['superadmin', 'admin', 'manager', 'engineer', 'backoffice', 'user', 'marketing', 'accounts'];
// Not 'analytics': it is kept from HR on purpose (ALL_ROLES_NO_HR), and listing
// it here switched it back on at every other refresh.
const HR_ALL_ROLES_KEYS = new Set(['my-quotations', 'travel-schedule']);
const OLD_SALES_ROLES_NO_HR: UserRole[] = [...OLD_ALL_ROLES_NO_HR, ...TMS_ROLE_KEYS];

// Office Operation Expenses widened from HR + Super Admin to also include
// Admin. Literal snapshot of the old default (not a derived array) so it can't
// drift if HR_MODULE_ROLES changes again later. Same don't-clobber-an-admin-
// edit guard as every reconciliation above: a row whose visibility was already
// customised via Module Manager keeps whatever the admin set.
const OLD_HR_MODULE_ROLES_NO_ADMIN: UserRole[] = ['hr', 'superadmin'];

// Travel Schedule moved from Sales to the new HR section — same
// don't-clobber-an-admin-edit guard: only rewrites a row that still holds
// the old default 'Sales' section value.
const RESECTIONED_TO_HR_KEYS = new Set(['travel-schedule']);
const OLD_SECTION_FOR_HR = 'Sales';
const NEW_SECTION_FOR_HR = 'HR';

// Task Planner moved from Administration to Workspace, beside My Tasks and
// Team Tasks. Same don't-clobber-an-admin-edit guard as every reconciliation
// here: a row an admin has already re-sectioned through Module Manager keeps
// their placement, because it no longer holds the old default.
// The Partner Portal's six non-dashboard tiles moved out of one flat
// "Partner Portal" list into Sales / Marketing / Support, so the portal is
// grouped the way staff already see the app.
//
// Same don't-clobber-an-admin-edit guard as every reconciliation here: a row
// only moves if it still holds the seeded 'Partner Portal' section, and its
// order only resets if it still holds the order it had in that old flat
// list. A tile an admin has already re-sectioned or reordered through Module
// Manager keeps their placement.
const PARTNER_RESECTION: Record<string, { from: string; section: string; oldOrder: number; order: number }> = {
  'partner-projects': { from: PARTNER_SECTION, section: PARTNER_SALES_SECTION, oldOrder: 2, order: 1 },
  'partner-quotations': { from: PARTNER_SECTION, section: PARTNER_SALES_SECTION, oldOrder: 3, order: 2 },
  'partner-demos': { from: PARTNER_SECTION, section: PARTNER_SALES_SECTION, oldOrder: 4, order: 3 },
  'partner-support': { from: PARTNER_SECTION, section: PARTNER_SUPPORT_SECTION, oldOrder: 5, order: 1 },
  'partner-materials': { from: PARTNER_SECTION, section: PARTNER_MARKETING_SECTION, oldOrder: 6, order: 1 },
  'partner-marketing-requests': { from: PARTNER_SECTION, section: PARTNER_MARKETING_SECTION, oldOrder: 7, order: 2 }
};

// Staff-side partner pages split out of Sales (and Partner Analytics out of
// Reports) into their own Partners section, so they are easy to find.
// Same guard as PARTNER_RESECTION: section and order only move while the row
// still holds the seeded value, so an admin's Module Manager edit stands.
const PARTNERS_RESECTION: Record<string, { from: string; oldOrder: number; order: number }> = {
  partners: { from: 'Sales', oldOrder: 10, order: 1 },
  [PARTNER_WORKSPACE_MODULE_KEY]: { from: 'Sales', oldOrder: 11, order: 2 },
  'quotation-requests': { from: 'Sales', oldOrder: 5, order: 3 },
  'partner-analytics': { from: 'Reports', oldOrder: 5, order: 4 }
};

const OLD_TASK_PLANNER_SECTION = 'Administration';
const NEW_TASK_PLANNER_SECTION = 'Workspace';
// After My Tasks (0) and Team Tasks (1).
const NEW_TASK_PLANNER_ORDER = 2;

// Admin Expenses widened from Super Admin + Admin to also include HR (an HR
// staff member reported being unable to open it — it's HR-section data
// entered on employees' behalf, so HR should have always had it). Same
// don't-clobber-an-admin-edit guard as every reconciliation above.
const OLD_ADMIN_EXPENSES_ROLES: UserRole[] = ['superadmin', 'admin'];
const NEW_ADMIN_EXPENSES_ROLES: UserRole[] = ['superadmin', 'admin', 'hr'];

// Accounts > Payments shipped visible to every 'manager', which meant the
// Sales managers and the Back Office manager could all open the company's
// payment queue. Seed defaults are never re-applied to a module that already
// exists, so the stored row needs this. Guarded on the exact old value, like
// every reconciliation here: if an admin has already edited this tile's roles
// through Module Manager, their choice stands.
const OLD_ACCOUNTS_PAYMENTS_ROLES: UserRole[] = ['superadmin', 'admin', 'manager', 'accounts'];

// HR section widened to every TMS role too — HR Dashboard, Travel Schedule,
// and Reimbursement previously stopped at ALL_ROLES, so technical-manager/
// team-lead/technician accounts couldn't see the HR section at all. Literal
// snapshot of ALL_ROLES (not `= ALL_ROLES`), same don't-clobber-an-admin-edit
// guard as every reconciliation above.
const OLD_ALL_ROLES_SNAPSHOT: UserRole[] = ['superadmin', 'admin', 'manager', 'engineer', 'backoffice', 'user', 'marketing', 'accounts', 'hr'];
const HR_SECTION_TMS_ACCESS_KEYS = new Set(['travel-schedule', 'reimbursement']);

// Existing Quotations widened to every TMS role too — technical staff may
// now create quotations (lib/technicalRoles.ts), but ALL_ROLES left
// technical-manager/team-lead/technician with no nav entry to find them.
// Same OLD_ALL_ROLES_SNAPSHOT guard as HR_SECTION_TMS_ACCESS_KEYS above; none
// of the older my-quotations rules (MARKETING_/TECHNICAL_MERGE_/ACCOUNTS_/
// HR_ALL_ROLES_KEYS) match SALES_ROLES_WITH_TMS, so nothing flips it back.
const MY_QUOTATIONS_TMS_ACCESS_KEY = 'my-quotations';

// My Tasks widened to every TMS role too — same gap as Existing Quotations
// above: it stopped at ALL_ROLES, so technical-manager/team-lead/technician
// accounts never saw their own task inbox in the sidebar. Same
// OLD_ALL_ROLES_SNAPSHOT don't-clobber-an-admin-edit guard.
const MY_TASKS_TMS_ACCESS_KEY = 'my-tasks';

// "Assign Task" upgraded in-place into "Task Planner" — same key, so this
// only rewrites label/href/icon/desc, and only if the row still holds every
// one of the exact old defaults (an admin who already renamed/re-iconed this
// tile via Module Manager keeps their own edit, same guard as every
// reconciliation above).
const TASK_PLANNER_KEY = 'admin-task-assignment';
const OLD_TASK_PLANNER_LABEL = 'Assign Task';
const OLD_TASK_PLANNER_HREF = '/admin/task-assignment';
const OLD_TASK_PLANNER_ICON = 'send';
const OLD_TASK_PLANNER_DESC = 'Assign a task to any employee in any department.';

// "HR Reports" (daily/monthly/employee HR-TASK reports) was rebuilt as the
// HR Expense Report over Reimbursement + Admin Expense + Office Operation
// spend, after the HR Tasks module it used to report on was removed. Same
// key and href, so only the label/desc change — and only while the row
// still holds the exact old defaults, so an admin's own Module Manager edit
// is never clobbered.
// Team Daily Reports absorbed into the Daily Report page as a second tab
// (see ABSORBED_INTO_MERGED_PAGE), so the surviving tile's description has to
// mention it. Guarded on the exact old default, like every reconciliation
// here: an admin who has already reworded this tile keeps their own text.
const DAILY_REPORT_KEY = 'daily-report';
const OLD_DAILY_REPORT_DESC =
  'File your daily activity report, track your submission history, and claim leave for a day you were away.';
const NEW_DAILY_REPORT_DESC =
  'File your daily activity report, claim leave for a day you were away, and — if you manage a team — see who has filed.';

const HR_REPORTS_KEY = 'hr-reports';
const OLD_HR_REPORTS_LABEL = 'HR Reports';
// Renamed to the plural; only a row still on the old default is relabelled.
const OLD_ASSETS_LABEL = 'Asset Management';
const OLD_HR_REPORTS_DESC = 'Daily task, monthly performance, and employee work reports.';

function sameRoles(a: UserRole[], b: UserRole[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((role, i) => role === sortedB[i]);
}

function toRecord(row: Model): ModuleConfigRecord {
  const plain = row.get({ plain: true }) as Record<string, unknown>;
  return {
    id: plain.id as string,
    key: plain.key as string,
    label: (plain.label as string) ?? '',
    desc: (plain.desc as string) ?? '',
    icon: (plain.icon as string) ?? '',
    href: (plain.href as string) ?? '',
    section: (plain.section as string) ?? '',
    order: plain.order as number,
    enabled: plain.enabled as boolean,
    isCustom: plain.isCustom as boolean,
    visibleToRoles: (plain.visibleToRoles as UserRole[]) ?? [],
    visibleToDepartments: (plain.visibleToDepartments as string[]) ?? []
  };
}

// Department gate layered on top of visibleToRoles — used by both
// isModuleAccessAllowed (below) and lib/tmsPageGuard.ts's page-level guard,
// so "can't see it in the sidebar" and "can't reach its page/API" can never
// drift apart. A privileged viewer bypasses this entirely, mirroring the
// existing isModuleAccessAllowed precedent for isPrivileged.
/**
 * Paths of features this viewer's department may not see (Module Manager's
 * Departments column / Department Master's Features), for the page gate in
 * AppShell. Only department limits — role visibility keeps working as before.
 */
export async function departmentBlockedPaths(viewer: { isPrivileged: boolean; department?: string | null; partnerId?: string | null }): Promise<string[]> {
  // Pages of modules the ORGANIZATION is not entitled to — for everyone,
  // privileged or not.
  const notEntitled = await blockedPrefixesForOrg(await configOrgId('module entitlement'));
  if (viewer.isPrivileged || viewer.partnerId) return notEntitled;
  const all = await listModuleConfigs();
  const paths = all
    .filter((m) => m.enabled && m.visibleToDepartments?.length && !departmentAllowsModule(m, viewer.department, false))
    .map((m) => modulePath(m.href));
  return [...new Set([...paths, ...notEntitled])];
}

/** Keys whose access comes from a special rule rather than visibleToRoles; the department limit is applied to them separately. */
function DEPARTMENT_CHECKED_SPECIAL(key: string): boolean {
  return key === PRODUCT_MANAGER_KEY || key === 'po-register' || key === ASSET_MODULE_KEY || key === HIRING_MODULE_KEY || key === FEEDBACK_MODULE_KEY || isHrExpenseModule(key) || isPartnerWorkspaceModule(key);
}

const requestDepartmentCache = new WeakMap<object, Promise<string | null>>();

/**
 * The signed-in user's department name, for module checks whose caller didn't
 * pass one. null outside a request or when the user has none. Once per request.
 */
async function requestUserDepartment(): Promise<string | null> {
  let store: { get(name: string): { value: string } | undefined };
  try {
    const { cookies } = await import('next/headers');
    store = (await cookies()) as unknown as typeof store;
  } catch {
    return null;
  }
  let pending = requestDepartmentCache.get(store);
  if (!pending) {
    pending = (async () => {
      const { SESSION_COOKIE, verifySessionToken } = await import('./auth');
      const session = await verifySessionToken(store.get(SESSION_COOKIE)?.value);
      if (!session) return null;
      const { findUserById } = await import('./userStore');
      return (await findUserById(session.sub))?.department || null;
    })().catch(() => null);
    requestDepartmentCache.set(store, pending);
  }
  return pending;
}

// "My Sold Projects" is a SALES ATTRIBUTION page: it lists TMS projects tied
// to a deal the viewer sold (TmsProject.sales_person_username, stamped once
// at handoff by lib/tmsHandoff.ts). Nobody in a technical department ever
// appears in that column, so the tile can only ever render an empty table
// for them — their equivalent is 'tms-completed-projects', the delivery
// record.
//
// visibleToRoles alone cannot express this: 'engineer' is a SHARED role key
// — it sits in both the sales-side ALL_ROLES and TMS_ROLE_KEYS — so dropping
// it would also take the tile away from a Sales-side engineer who legitimately
// sells. visibleToDepartments cannot express it either: that column is an
// ALLOW-list, and "every department except the four technical ones" would mean
// enumerating Sales, Marketing, Accounts, Back Office, HR, Admin… and silently
// excluding every department created after today.
//
// So the rule is stated where it actually belongs: by department, against the
// four technical departments, applied in BOTH listVisibleModules (the nav) and
// isModuleAccessAllowed (page guard + API), so "can't see the tile" and
// "can't call the endpoint" cannot drift apart.
const SALES_ATTRIBUTION_KEY = 'my-sold-projects';

function isTechnicalDepartment(department: string | undefined | null): boolean {
  const name = (department || '').trim();
  return !!name && (TMS_DEPARTMENTS as readonly string[]).includes(name);
}

export function departmentAllowsModule(config: ModuleConfigRecord, department: string | undefined | null, isPrivileged: boolean): boolean {
  if (isPrivileged) return true;
  if (!config.visibleToDepartments?.length) return true;
  return !!department && config.visibleToDepartments.includes(department);
}

// One seed/reconcile pass per organization at a time. A page often loads an
// organization's screens through several calls at once (Platform →
// Organization → Modules does), and two first-time seeds racing each other
// both inserted the same rows: SequelizeUniqueConstraintError.
const seedingInFlight = new Map<string, Promise<void>>();

function ensureSeededAndReconciled(orgId: string): Promise<void> {
  const running = seedingInFlight.get(orgId);
  if (running) return running;
  const pass = seedAndReconcile(orgId).finally(() => seedingInFlight.delete(orgId));
  seedingInFlight.set(orgId, pass);
  return pass;
}

async function seedAndReconcile(orgId: string): Promise<void> {
  const count = await db.ModuleConfig.count({ where: orgWhere(orgId) });
  if (count === 0) {
    // ignoreDuplicates (ON CONFLICT DO NOTHING): another server process may be seeding the same organization.
    await db.ModuleConfig.bulkCreate(SEED_MODULES.map((m) => ({ ...m, organization_id: orgId })) as never, { ignoreDuplicates: true });
    return;
  }

  await db.ModuleConfig.destroy({ where: orgWhere(orgId, { key: [...RETIRED_KEYS] }) });

  const stored = await db.ModuleConfig.findAll({ where: orgWhere(orgId) });
  const existingKeys = new Set<string>();
  for (const row of stored) {
    const plain = row.get({ plain: true }) as Record<string, unknown>;
    const key = plain.key as string;
    existingKeys.add(key);
    const attrs: Record<string, unknown> = {};
    const forced = FORCED_RELABELS[key];
    if (forced && plain.label === OLD_DEFAULT_LABELS[key]) attrs.label = forced;
    const secondStage = SECOND_STAGE_RELABELS[key];
    if (secondStage && plain.label === OLD_STAGE_ONE_LABELS[key]) attrs.label = secondStage;
    // tms-projects took over tms-dashboard's old #1 position when it absorbed
    // it — only moves a row still sitting at its old default order 2 (an
    // admin who already reordered the TMS section keeps their own order).
    if (key === 'tms-projects' && plain.order === 2) attrs.order = 1;
    // 'partners' moved from order 9 to 10 to make room for the new 'billing'
    // tile that now sits at 9. Guarded on the exact old value, like every
    // reconciliation here: an admin who already reordered this tile keeps it.
    if (key === 'partners' && plain.order === 9) attrs.order = 10;
    if (RESECTIONED_KEYS.has(key) && plain.section === OLD_SECTION) attrs.section = NEW_SECTION;
    if (RESECTIONED_KEYS_V2.has(key) && plain.section === OLD_SECTION_V2) attrs.section = NEW_SECTION_V2;
    if (key === SUPPORT_RESECTION_KEY && plain.section === OLD_SUPPORT_SECTION) attrs.section = NEW_SUPPORT_SECTION;
    // Partner Portal -> Sales / Marketing / Support. Section and order are
    // guarded independently, matching the Technical Support move below: a
    // row already moved by an earlier pass must still get its order reset,
    // and vice versa.
    const partnerMove = PARTNER_RESECTION[key];
    if (partnerMove) {
      if (plain.section === partnerMove.from) attrs.section = partnerMove.section;
      if (plain.order === partnerMove.oldOrder) attrs.order = partnerMove.order;
    }
    const partnersMove = PARTNERS_RESECTION[key];
    if (partnersMove && plain.section === partnersMove.from) {
      attrs.section = 'Partners';
      // 'partners' may still hold 9 (the 9 -> 10 move above applies in the same pass).
      if (plain.order === partnersMove.oldOrder || (key === 'partners' && plain.order === 9)) attrs.order = partnersMove.order;
    }
    // Order is reset on its own condition rather than inside the move above:
    // the two reconciliations are independent, and a row whose section has
    // already been moved by an earlier pass would otherwise keep the order 2
    // it only had because it sat second under Back Office. Guarded on the
    // seeded value, so an admin's own ordering is never clobbered.
    if (key === SUPPORT_RESECTION_KEY && plain.order === 2) attrs.order = 1;
    if (FORCED_VISIBILITY_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_VISIBILITY)) attrs.visibleToRoles = NEW_VISIBILITY;
    if (TMS_SALES_ACCESS_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_VISIBILITY_SALES)) attrs.visibleToRoles = NEW_VISIBILITY_SALES;
    if (TMS_ALL_ROLES_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_TMS_ALL_ROLES)) attrs.visibleToRoles = TMS_ALL_ROLES;
    if (key === 'tms-procurement' && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_TMS_PROCUREMENT_ROLES)) attrs.visibleToRoles = TMS_ALL_ROLES.filter((r) => r !== 'technician');
    if (TMS_MANAGER_ONLY_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_TMS_MANAGER_ONLY_ROLES)) attrs.visibleToRoles = TMS_MANAGER_ONLY_ROLES;
    if (MARKETING_ALL_ROLES_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_ALL_ROLES_NO_MARKETING)) attrs.visibleToRoles = ALL_ROLES;
    if (TMS_SALES_ACCESS_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_SALES_ROLES_NO_MARKETING)) attrs.visibleToRoles = SALES_ROLES_WITH_TMS;
    if (TECHNICAL_MERGE_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_ALL_ROLES_WITH_TECHNICAL)) attrs.visibleToRoles = ALL_ROLES;
    if (TMS_SALES_ACCESS_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_SALES_ROLES_WITH_TECHNICAL)) attrs.visibleToRoles = SALES_ROLES_WITH_TMS;
    if (ACCOUNTS_ALL_ROLES_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_ALL_ROLES_NO_ACCOUNTS)) attrs.visibleToRoles = ALL_ROLES;
    if (TMS_SALES_ACCESS_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_SALES_ROLES_NO_ACCOUNTS)) attrs.visibleToRoles = SALES_ROLES_WITH_TMS;
    if (HR_ALL_ROLES_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_ALL_ROLES_NO_HR)) attrs.visibleToRoles = ALL_ROLES;
    if (TMS_SALES_ACCESS_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_SALES_ROLES_NO_HR)) attrs.visibleToRoles = SALES_ROLES_WITH_TMS;
    if (RESECTIONED_TO_HR_KEYS.has(key) && plain.section === OLD_SECTION_FOR_HR) { attrs.section = NEW_SECTION_FOR_HR; attrs.order = 1; }
    if (HR_RESTRICTED_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_HR_MODULE_ROLES_NO_ADMIN)) attrs.visibleToRoles = HR_MODULE_ROLES;
    if (HR_SECTION_TMS_ACCESS_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_ALL_ROLES_SNAPSHOT)) attrs.visibleToRoles = SALES_ROLES_WITH_TMS;
    if (key === MY_QUOTATIONS_TMS_ACCESS_KEY && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_ALL_ROLES_SNAPSHOT)) attrs.visibleToRoles = SALES_ROLES_WITH_TMS;
    if (key === MY_TASKS_TMS_ACCESS_KEY && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_ALL_ROLES_SNAPSHOT)) attrs.visibleToRoles = SALES_ROLES_WITH_TMS;
    if (FORCED_ICON_KEYS.has(key) && plain.icon === OLD_DEFAULT_ICONS[key]) attrs.icon = NEW_DEFAULT_ICONS.get(key);
    if (key === TASK_PLANNER_KEY && plain.label === OLD_TASK_PLANNER_LABEL) attrs.label = 'Task Planner';
    if (key === TASK_PLANNER_KEY && plain.href === OLD_TASK_PLANNER_HREF) attrs.href = '/admin/task-planner';
    // Users merged into /tms/team; a stored row still on the redirect URL is moved to the real one.
    if (key === 'tms-users' && plain.href === '/tms/users') attrs.href = '/tms/team';
    if (key === TASK_PLANNER_KEY && plain.icon === OLD_TASK_PLANNER_ICON) attrs.icon = 'kanban-square';
    if (key === TASK_PLANNER_KEY && plain.desc === OLD_TASK_PLANNER_DESC) attrs.desc = 'Plan, assign and track work across departments and employees.';
    if (key === TASK_PLANNER_KEY && plain.section === OLD_TASK_PLANNER_SECTION) { attrs.section = NEW_TASK_PLANNER_SECTION; attrs.order = NEW_TASK_PLANNER_ORDER; }
    // PO Register was first seeded under Sales; it belongs in Operations.
    if (key === 'po-register' && plain.section === 'Sales') { attrs.section = 'Operations'; attrs.order = 2; }
    // Interior & Modular Design moved out of Sales into its own section (see
    // its seed above). Guarded on the old section so an admin who already
    // filed either tile somewhere else keeps their own placement.
    if (INTERIOR_RESECTION_KEYS.has(key) && plain.section === OLD_INTERIOR_SECTION) {
      attrs.section = NEW_INTERIOR_SECTION;
      attrs.order = key === 'interior-catalogue' ? 2 : 1;
    }
    // Task Planner is for inter-department work — any employee assigns to any
    // other, so it opened up from the privileged roles to everyone. Guarded on
    // the exact old value so an admin's own visibility choice survives.
    if (key === TASK_PLANNER_KEY && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], PRIVILEGED_ROLES)) attrs.visibleToRoles = SALES_ROLES_WITH_TMS;
    if (key === DAILY_REPORT_KEY && plain.desc === OLD_DAILY_REPORT_DESC) attrs.desc = NEW_DAILY_REPORT_DESC;
    if (key === HR_REPORTS_KEY && plain.label === OLD_HR_REPORTS_LABEL) attrs.label = 'HR Expense Report';
    if (key === ASSET_MODULE_KEY && plain.label === OLD_ASSETS_LABEL) attrs.label = 'Assets Management';
    // Shared the name 'Billing' with the Sales tile, which is a different page.
    if (key === 'billing-settings' && plain.label === 'Billing') attrs.label = 'MatrixIQ Subscription';
    if (key === HR_REPORTS_KEY && plain.desc === OLD_HR_REPORTS_DESC) attrs.desc = 'Reimbursement, admin expense, and office operation spend by period, employee, or department.';
    if (key === 'admin-expenses' && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_ADMIN_EXPENSES_ROLES)) attrs.visibleToRoles = NEW_ADMIN_EXPENSES_ROLES;
    if (ACCOUNTS_RESTRICTED_KEYS.has(key) && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], OLD_ACCOUNTS_PAYMENTS_ROLES)) attrs.visibleToRoles = ACCOUNTS_MODULE_ROLES;
    // HR never sells and never needs pipeline analytics — narrowed off the
    // shared ALL_ROLES/SALES_ROLES_WITH_TMS baseline. Guarded on the exact
    // previous value, like every reconciliation here, so an admin who
    // already customised either tile's visibility keeps their own choice.
    // Company Celebration was seeded with the same icon as Festival
    // Greetings (both 'party-popper') — indistinguishable in the nav.
    // Guarded on the exact old value so an admin's own icon pick survives.
    if (key === 'hr-celebrations' && plain.icon === 'party-popper') attrs.icon = 'cake';
    if (key === 'analytics' && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], ALL_ROLES)) attrs.visibleToRoles = ALL_ROLES_NO_HR;
    if (key === 'my-sold-projects' && sameRoles((plain.visibleToRoles as UserRole[]) ?? [], SALES_ROLES_WITH_TMS)) attrs.visibleToRoles = SALES_ROLES_WITH_TMS_NO_HR;
    // "My Sold Projects" dropped off the technical nav: the TMS role keys are
    // removed, so a technician/team lead/technical manager no longer sees a
    // tile that can only ever be empty for them (they never sell). Their
    // replacement is 'tms-completed-projects'. Guarded on the exact previous
    // value, like every reconciliation here, so an admin's own choice stands.
    // Both previous seeded values are accepted so the row lands on the new
    // value in ONE pass — the rule right above would otherwise only stage
    // SALES_ROLES_WITH_TMS_NO_HR into `attrs`, leaving this check reading a
    // stale `plain` and needing a second request to converge.
    if (
      key === 'my-sold-projects' &&
      (sameRoles((plain.visibleToRoles as UserRole[]) ?? [], SALES_ROLES_WITH_TMS_NO_HR) || sameRoles((plain.visibleToRoles as UserRole[]) ?? [], SALES_ROLES_WITH_TMS))
    ) {
      attrs.visibleToRoles = ALL_ROLES_NO_HR;
    }
    if (Object.keys(attrs).length) await row.update(attrs as never);
  }

  // Reuses the keys already fetched above instead of re-querying the same
  // table a second time — this function runs on every module-gated request
  // (see proxy.ts), so a redundant round trip here is paid constantly.
  const missing = SEED_MODULES.filter((m) => !existingKeys.has(m.key));
  if (missing.length) await db.ModuleConfig.bulkCreate(missing.map((m) => ({ ...m, organization_id: orgId })) as never, { ignoreDuplicates: true });
}

/**
 * One organization's menu layout — every built-in screen with its section,
 * order and name as set in that organization's Module Manager. The Platform
 * uses NANTA's to lay out every organization's screens. Screens the
 * organization has no row for yet come from the built-in list.
 */
export async function listOrgModuleLayout(orgId: string): Promise<{ key: string; label: string; desc: string; section: string; order: number; icon: string }[]> {
  const pick = (m: { key: string; label: string; desc: string; section: string; order: number; icon: string }) => ({ key: m.key, label: m.label, desc: m.desc, section: m.section, order: m.order, icon: m.icon });
  const seeds = SEED_MODULES.map(pick);
  if (!isUuid(orgId)) return seeds;
  await ensureSeededAndReconciled(orgId);
  const rows = (await db.ModuleConfig.findAll({ where: orgWhere(orgId, { isCustom: false }) })).map((r) => pick(toRecord(r)));
  const have = new Set(rows.map((r) => r.key));
  return [...rows, ...seeds.filter((s) => !have.has(s.key))];
}

/**
 * Platform → Organization → Modules: which of a module's screens are on for
 * one organization (module_config.enabled, the same switch that org's own
 * Module Manager uses). Takes the organization explicitly — the Platform acts
 * on other organizations, never through the request's own org.
 */
export async function getOrgScreenStates(orgId: string): Promise<Record<string, boolean>> {
  if (!isUuid(orgId)) return {};
  await ensureSeededAndReconciled(orgId);
  const rows = await db.ModuleConfig.findAll({ where: orgWhere(orgId), attributes: ['key', 'enabled'] });
  return Object.fromEntries(rows.map((r) => [r.get('key') as string, !!r.get('enabled')]));
}

/** Turns exactly `onKeys` on and the rest of `moduleKeys` off for one organization. */
export async function setOrgScreens(orgId: string, moduleKeys: string[], onKeys: string[]): Promise<void> {
  if (!isUuid(orgId) || !moduleKeys.length) return;
  await ensureSeededAndReconciled(orgId);
  const on = moduleKeys.filter((k) => onKeys.includes(k));
  const off = moduleKeys.filter((k) => !onKeys.includes(k));
  if (on.length) await db.ModuleConfig.update({ enabled: true } as never, { where: orgWhere(orgId, { key: on }) });
  if (off.length) await db.ModuleConfig.update({ enabled: false } as never, { where: orgWhere(orgId, { key: off }) });
  invalidateCache(MODULES_CACHE_PREFIX + orgId);
}

export async function listModuleConfigs(): Promise<ModuleConfigRecord[]> {
  const orgId = await moduleOrgId();
  return cached(MODULES_CACHE_PREFIX + orgId, MODULES_CACHE_TTL_MS, async () => {
    await ensureSeededAndReconciled(orgId);
    const rows = await db.ModuleConfig.findAll({ where: orgWhere(orgId) });
    const records = rows.map(toRecord);
    return records.sort((a, b) => (a.section === b.section ? a.order - b.order : a.section.localeCompare(b.section)));
  });
}

/**
 * The screens of the modules the current organization has (its plan, an add-on
 * or a grant), plus the core ones everybody has — switched on or off, so what
 * Module Manager turned off can be turned on again there.
 */
export async function listEntitledModuleConfigs(): Promise<ModuleConfigRecord[]> {
  return filterEntitledTiles(await listModuleConfigs());
}

/** Those of them that are switched on — the same answer Platform → Organization → Modules shows. */
export async function listOrgScreensOn(): Promise<string[]> {
  return (await listEntitledModuleConfigs()).filter((m) => m.enabled).map((m) => m.key);
}

// What Dashboard actually renders — enabled modules visible to this role AND
// (for the handful of department-gated modules, e.g. TMS) this department.
// `department` is optional so every pre-Section-TMS call site keeps
// compiling — it only matters for modules that actually set
// visibleToDepartments (departmentAllowsModule short-circuits true for every
// other module regardless). `isDepartmentManager` is the same kind of
// optional add-on for MANAGER_GATED_KEYS (team-tasks) — the caller resolves
// it once (isUserADepartmentManager) and passes it in, since this function
// itself has no viewer username to look it up with.
// Nav-only consolidation: these module keys still exist as real, independently
// permission-gated ModuleConfig rows (Module Manager keeps showing and
// editing them individually — admins still need per-tab granularity), but
// each one's function now lives as a tab inside a sibling module's merged
// page instead of getting its own sidebar tile. Keeps the permission data
// model and every isModuleActionAllowed()/requireTmsAction() check untouched;
// only the nav listing changes. See the matching merged page/view for each:
// tms-tab-access -> app/tms/team/page.tsx (components/TmsTeamView.tsx).
// product-catalog-overrides -> app/admin/products/page.tsx (components/ProductsAdminView.tsx).
// my-quotations -> app/quotation/page.tsx (components/QuotationsView.tsx).
// tms-dashboard -> app/tms/projects/page.tsx (components/TmsProjectsView.tsx).
// team-daily-reports -> app/daily-reports/page.tsx (components/DailyReportsPageView.tsx),
//   where it is a second tab shown only to someone who actually manages a
//   team. Its row stays MANAGER_GATED_KEYS and keeps its own visibleToRoles,
//   so every isModuleAccessAllowed('team-daily-reports', …) check in
//   app/api/daily-reports/team/* is unaffected — only the sidebar tile goes.
//   Its section/order are now inert, since an absorbed key is never listed.
const ABSORBED_INTO_MERGED_PAGE = new Set([
  'tms-tab-access',
  'product-catalog-overrides',
  'my-quotations',
  'tms-dashboard',
  'team-daily-reports'
]);

export async function listVisibleModules(viewer: {
  role: UserRole;
  isPrivileged: boolean;
  department?: string | null;
  isDepartmentManager?: boolean;
  // Needed by the HR-expense modules, which are granted to named people
  // rather than to a role (lib/hrExpenseAccess.ts). Optional so existing
  // callers compile; without it those three tiles show for the admin tier
  // only, which fails closed rather than open.
  username?: string;
  // '' / undefined for internal staff. See PARTNER_RESTRICTED_KEYS.
  partnerId?: string | null;
  // Whether this person is involved with any partner. Resolved by the
  // caller because the answer needs a query and this filter is synchronous
  // — the same arrangement isDepartmentManager uses. See
  // lib/partnerWorkspaceAccess.ts.
  isPartnerStakeholder?: boolean;
  // Manages at least one product (lib/productManagerStore.ts's
  // isProductManager) — resolved by the caller, same as isDepartmentManager.
  isProductManager?: boolean;
}): Promise<ModuleConfigRecord[]> {
  const all = await listModuleConfigs();
  const isPartner = !!viewer.partnerId;
  // PO Register is Back Office only (lib/poRegisterAccess.ts) — async check, resolved once up front.
  const poRegisterTeam = !isPartner && all.some((m) => m.key === 'po-register' && m.enabled) ? await isPoRegisterTeam(viewer) : false;
  // Asset Management is granted per person (lib/assetAccess.ts) — also async, resolved once.
  const assetUser = !isPartner && all.some((m) => m.key === ASSET_MODULE_KEY && m.enabled) ? await canAccessAssets(viewer) : false;
  // Hiring is granted by role, department management or interview assignment (lib/hiring/access.ts).
  const hiringUser = !isPartner && all.some((m) => m.key === HIRING_MODULE_KEY && m.enabled) ? await canAccessHiring(viewer) : false;
  // The top admin of an organization without a Super Admin sees what one would (lib/orgTopRole.ts).
  const topAdmin = !isPartner && viewer.role === 'admin' && isTopRole(viewer.role, await configOrgId('module list'));
  const roleSees = (m: ModuleConfigRecord) => m.visibleToRoles.includes(viewer.role) || (topAdmin && m.visibleToRoles.includes('superadmin'));
  const visible = all.filter((m) => {
    if (!m.enabled) return false;
    if (ABSORBED_INTO_MERGED_PAGE.has(m.key)) return false;
    // A partner's nav is the portal and nothing else — checked before every
    // other rule so no later branch (isPrivileged bypasses, department
    // grants, named-individual grants) can widen it.
    if (isPartner) return PARTNER_RESTRICTED_KEYS.has(m.key) && partnerTileAllowsRole(m, viewer.role);
    if (PARTNER_RESTRICTED_KEYS.has(m.key)) return false;
    // MANAGER_GATED_KEYS bypasses the role-list check entirely — a
    // department manager can hold ANY role (technical-manager, engineer,
    // plain 'user', legacy 'manager', ...; there's no one shared role a
    // static visibleToRoles list could name), so falling through to
    // m.visibleToRoles.includes(viewer.role) below would wrongly exclude a
    // real manager whose role just isn't in the generic ALL_ROLES set —
    // exactly the 'technical-manager' gap this module exists to fix.
    if (MANAGER_GATED_KEYS.has(m.key)) return (viewer.isPrivileged || !!viewer.isDepartmentManager) && departmentAllowsModule(m, viewer.department, true);
    // "My Products" is for Product Managers only — people who manage at
    // least one product — whatever their role, and with no isPrivileged bypass.
    // The special rules below still honour a department limit set in
    // Module Manager / Department Master (same as isModuleAccessAllowed).
    if (DEPARTMENT_CHECKED_SPECIAL(m.key) && !departmentAllowsModule(m, viewer.department, viewer.isPrivileged)) return false;
    if (m.key === PRODUCT_MANAGER_KEY) return !!viewer.isProductManager;
    if (m.key === 'po-register') return poRegisterTeam;
    if (m.key === ASSET_MODULE_KEY) return assetUser;
    if (m.key === HIRING_MODULE_KEY) return hiringUser;
    // Granted to named individuals, not to a role — so visibleToRoles can't
    // express it and is bypassed for these three keys. `enabled` above still
    // applies, so Module Manager can still switch them off entirely.
    if (isHrExpenseModule(m.key)) return canAccessHrExpenseModule(m.key, viewer);
    // Granted by involvement rather than by role: whoever may create a
    // partner, or is the creator/relationship manager of one. A role list
    // cannot express it — the people who do this sit on the generic 'user'
    // role alongside a dozen others.
    if (isPartnerWorkspaceModule(m.key)) return canSeePartnerWorkspace(viewer);
    // The feedback drive removes ITSELF. No cron job to fail and no flag
    // for anyone to remember to switch off: once the window has passed the
    // tile simply stops being returned, and the page and the submit
    // endpoint close on the same date (lib/feedbackWindow.ts). The admin
    // tile is deliberately NOT gated — the responses still need reading.
    // Visible to EVERY internal person while the window is open, whatever
    // their role — the point of the drive is to hear from all of them. A
    // static visibleToRoles list cannot express that: roles are
    // admin-editable strings (UserRole = string), and ALL_ROLES already
    // omits technical-manager, team-lead and technician, so three technical
    // managers would simply never have been asked. Partners are excluded by
    // the portal branch above, which runs first.
    if (m.key === FEEDBACK_MODULE_KEY) return isFeedbackWindowOpen();
    // See SALES_ATTRIBUTION_KEY: a technical department never has sold
    // projects. Kept in step with isModuleAccessAllowed's identical check.
    if (m.key === SALES_ATTRIBUTION_KEY && isTechnicalDepartment(viewer.department)) return false;
    return roleSees(m) && departmentAllowsModule(m, viewer.department, viewer.isPrivileged);
  });
  // AI Settings and AI Knowledge are one page for whoever has both (a
  // Knowledge tab inside AI Settings), so the sidebar shows one entry. A
  // department manager who has only AI Knowledge keeps that entry.
  const mergedAi = visible.some((m) => m.key === 'ai-sales-agent') ? visible.filter((m) => m.key !== 'ai-knowledge') : visible;
  // Team Tasks is a tab of the Tasks page (app/my-tasks/page.tsx) for whoever
  // also has My Tasks, so the sidebar shows one entry. Someone with Team Tasks
  // only keeps its own entry. The team-tasks row and its checks are unchanged.
  const merged = mergedAi.some((m) => m.key === 'my-tasks') ? mergedAi.filter((m) => m.key !== 'team-tasks') : mergedAi;
  // Tiles of modules the organization is not entitled to (lib/entitlements.ts)
  // — the same step 0 isModuleAccessAllowed applies, so nav and API agree.
  return filterEntitledTiles(merged);
}

// Real access control for a module's record/page API — the single source of
// truth for both built-in modules (see proxy.ts's BUILTIN_MODULE_GATES) and
// custom modules (see customModuleStore.ts's getModuleForViewer), keyed off
// THIS store's ModuleConfigRecord (what Module Manager actually edits), not
// any other per-module "enabled" flag a module's own admin surface might
// have. A disabled module blocks EVERYONE, including privileged roles; an
// enabled module restricted to certain roles only blocks non-privileged
// viewers — so a role that isn't supposed to see a module can't reach its
// data by hitting the API directly even if they know the URL.
export async function isModuleAccessAllowed(
  key: string,
  viewer: { role: UserRole; isPrivileged: boolean; department?: string | null; isDepartmentManager?: boolean; username?: string; partnerId?: string | null; isPartnerStakeholder?: boolean; isProductManager?: boolean }
): Promise<boolean> {
  const all = await listModuleConfigs();
  const config = all.find((m) => m.key === key);
  if (!config || !config.enabled) return false;

  // Step 0 — the organization's module entitlements (plan, add-ons, Platform
  // grants; lib/entitlements.ts). Before every role/department rule: no
  // permission inside an organization can widen what its plan allows.
  if (!(await checkNavKeyEntitlement(key)).allowed) return false;

  // Partner Portal gate, checked FIRST so neither direction can fall through
  // to a later bypass — mirrors listVisibleModules above, and must stay in
  // step with it so "can't see the tile" and "can't call the API" cannot
  // drift apart. Keyed on partnerId (the real binding), never on role.
  // Kept in step with listVisibleModules' partner branch above, including the
  // role check — otherwise a Partner User could reach a Partner Admin-only
  // page by typing its URL, since this is what the page guard asks.
  if (viewer.partnerId) return PARTNER_RESTRICTED_KEYS.has(key) && partnerTileAllowsRole(config, viewer.role);
  if (PARTNER_RESTRICTED_KEYS.has(key)) return false;

  // Department limit (Module Manager's Departments column / Department
  // Master's Features). Many callers pass only role + isPrivileged; for them
  // the department is looked up from the signed-in user, and only when this
  // module is actually limited — otherwise a person in an allowed department
  // would be refused just because the caller didn't say which one they're in.
  // SALES_ATTRIBUTION_KEY needs the department even though it carries no
  // visibleToDepartments list, so its check below gets a real answer instead
  // of `undefined` from the callers (getViewerContext, the page guards) that
  // don't carry one.
  const department =
    viewer.department !== undefined
      ? viewer.department
      : config.visibleToDepartments?.length || key === SALES_ATTRIBUTION_KEY
        ? await requestUserDepartment()
        : undefined;
  // Before every role rule and every isPrivileged bypass below — this is not
  // a permission narrowing but a "this page is structurally empty for you"
  // one, and it must hold for the nav, the page guard and the API alike.
  if (key === SALES_ATTRIBUTION_KEY && isTechnicalDepartment(department)) return false;
  // Keys decided by a special rule below (named people, involvement,
  // product ownership…) still honour the department limit.
  if (DEPARTMENT_CHECKED_SPECIAL(key) && !departmentAllowsModule(config, department, viewer.isPrivileged)) return false;

  // Named-individual grants (lib/hrExpenseAccess.ts). Checked before every
  // role rule below, including the isPrivileged bypass, so a 'manager'
  // can't reach HR/Admin spend through it.
  if (isHrExpenseModule(key)) return canAccessHrExpenseModule(key, viewer);

  // Admins, the HR Manager and named asset handlers (lib/assetAccess.ts) —
  // the same rule the tile list uses, before any isPrivileged bypass.
  if (key === ASSET_MODULE_KEY) return canAccessAssets(viewer);

  // HR, admins, department managers and assigned interviewers (lib/hiring/access.ts) — same rule as the tile list.
  if (key === HIRING_MODULE_KEY) return canAccessHiring(viewer);

  // Same involvement grant as the tile list, so "can see it" and "can call
  // its API" stay in step.
  if (isPartnerWorkspaceModule(key)) return canSeePartnerWorkspace(viewer);

  // MANAGER_GATED_KEYS bypasses the role-list check entirely, same reasoning
  // as listVisibleModules above — a department manager can hold any role, so
  // the `return config.visibleToRoles.includes(viewer.role)` fallback below
  // would wrongly reject a real manager whose role isn't in ALL_ROLES (e.g.
  // 'technical-manager').
  if (MANAGER_GATED_KEYS.has(key)) {
    if (!(viewer.isPrivileged || viewer.isDepartmentManager)) return false;
    return departmentAllowsModule(config, department, true);
  }

  // Same Product-Manager-only rule as the tile list.
  if (key === PRODUCT_MANAGER_KEY) return !!viewer.isProductManager;

  // TMS and HR-restricted keys don't get the generic isPrivileged bypass —
  // that flag is true for every 'manager' account (Sales, HR, Accounts, ...),
  // and TMS is meant to stay Technical Team + Admin/Super Admin only, while
  // HR_RESTRICTED_KEYS is meant to stay HR + Admin + Super Admin only. See
  // TMS_OVERSIGHT_ROLES / HR_MODULE_ROLES. Without this, the
  // `if (isPrivilegedHere) return true` below would hand every manager account
  // access regardless of visibleToRoles.
  const isPrivilegedHere = key.startsWith('tms')
    ? TMS_OVERSIGHT_ROLES.includes(viewer.role)
    : HR_RESTRICTED_KEYS.has(key)
      ? HR_MODULE_ROLES.includes(viewer.role)
      : ACCOUNTS_RESTRICTED_KEYS.has(key)
        ? ACCOUNTS_MODULE_ROLES.includes(viewer.role)
        : PRODUCT_MANAGER_ADMIN_RESTRICTED_KEYS.has(key)
          ? PRODUCT_MANAGER_ADMIN_ROLES.includes(viewer.role)
          : AI_RESTRICTED_KEYS.has(key)
            ? AI_ADMIN_ROLES.includes(viewer.role)
            : viewer.isPrivileged;

  if (!departmentAllowsModule(config, department, isPrivilegedHere)) return false;
  if (isPrivilegedHere) return true;
  return config.visibleToRoles.includes(viewer.role);
}

/**
 * Modules a manager gets only through the role list, never through isPrivileged
 * (isPrivilegedHere above): who is on that list is an admin's decision.
 */
export function managersNeedTheRole(key: string): boolean {
  return key.startsWith('tms') || [HR_RESTRICTED_KEYS, ACCOUNTS_RESTRICTED_KEYS, PRODUCT_MANAGER_ADMIN_RESTRICTED_KEYS, AI_RESTRICTED_KEYS].some((keys) => keys.has(key));
}

export async function updateModuleConfig(id: string, patch: Partial<Omit<ModuleConfigRecord, 'id' | 'key' | 'isCustom'>>): Promise<ModuleConfigRecord | null> {
  if (!isUuid(id)) return null;
  const row = await db.ModuleConfig.findOne({ where: orgWhere(await moduleOrgId(), { id }) });
  if (!row) return null;
  await row.update(patch as never);
  await invalidateModules();
  return toRecord(row);
}

/**
 * Pure: a module's new department list after deciding whether `department`
 * may see it. null = no change; 'only-this' = it can't be hidden from this
 * department without emptying the list (which would mean "every department").
 */
export function nextDepartmentList(list: string[], department: string, allow: boolean, otherDepartments: string[]): string[] | null | 'only-this' {
  const sees = list.length === 0 || list.includes(department);
  if (allow) return sees ? null : [...list, department];
  if (!sees) return null;
  const rest = list.length === 0 ? otherDepartments : list.filter((d) => d !== department);
  return rest.length ? rest : 'only-this';
}

/** A department was renamed: every module that names it follows the new name, so its people keep their access. */
export async function renameDepartmentInModules(oldName: string, newName: string): Promise<void> {
  if (!oldName || !newName || oldName === newName) return;
  const orgId = await moduleOrgId();
  const rows = await db.ModuleConfig.findAll({ where: orgWhere(orgId) });
  let changed = false;
  for (const row of rows) {
    const list = (row.get('visibleToDepartments') as string[] | null) ?? [];
    if (!list.includes(oldName)) continue;
    await row.update({ visibleToDepartments: [...new Set(list.map((d) => (d === oldName ? newName : d)))] } as never);
    changed = true;
  }
  if (changed) await invalidateModules();
}

/**
 * Department Master → "Features": which modules this department's people
 * may see. Per module:
 *   - show, and the module is limited to other departments → add this one;
 *   - hide, and the module is open to every department → limit it to
 *     every OTHER department (allDepartments minus this one);
 *   - hide, and the module lists this department → remove it. If that
 *     empties the list, the module would read as "every department" again,
 *     so it is left out of the change and reported instead.
 * A module named in neither list (turned off, or not one the organization
 * has, so the dialog didn't show it) is left as it is.
 * Roles still apply on top; admins see everything regardless.
 */
export async function setDepartmentModules(
  department: string,
  choice: { show: string[]; hide: string[] },
  allDepartments: string[]
): Promise<{ updated: number; onlyThisDepartment: string[] }> {
  const orgId = await moduleOrgId();
  const show = new Set(choice.show);
  const hide = new Set(choice.hide);
  const others = allDepartments.filter((d) => d !== department);
  const rows = await db.ModuleConfig.findAll({ where: orgWhere(orgId) });
  let updated = 0;
  const onlyThisDepartment: string[] = [];
  for (const row of rows) {
    const key = row.get('key') as string;
    if (!show.has(key) && !hide.has(key)) continue;
    const list = (row.get('visibleToDepartments') as string[] | null) ?? [];
    const next = nextDepartmentList(list, department, show.has(key), others);
    if (next === 'only-this') onlyThisDepartment.push(row.get('label') as string);
    else if (next) {
      await row.update({ visibleToDepartments: next } as never);
      updated += 1;
    }
  }
  if (updated) await invalidateModules();
  return { updated, onlyThisDepartment };
}

export async function reorderModules(orderedIds: string[]): Promise<void> {
  const orgId = await moduleOrgId();
  await Promise.all(orderedIds.map((id, i) => db.ModuleConfig.update({ order: i + 1 } as never, { where: orgWhere(orgId, { id }) })));
  await invalidateModules();
}

// Called when a Custom Module is created/updated/deleted (see
// lib/customModuleStore.ts) to keep its Module Manager entry in sync — the
// module's fields/approval config live in CustomModuleDef, but whether it
// shows up on the Dashboard/sidebar is still controlled here like any other
// module.
export async function upsertCustomModuleTile(input: { key: string; label: string; icon: string; section: string; enabled: boolean }): Promise<void> {
  const orgId = await moduleOrgId();
  const fullKey = `custom:${input.key}`;
  const existing = await db.ModuleConfig.findOne({ where: orgWhere(orgId, { key: fullKey }) });

  if (existing) {
    await existing.update({ label: input.label, icon: input.icon || 'wrench', section: input.section || 'Custom Modules', enabled: input.enabled } as never);
    await invalidateModules();
    return;
  }

  const section = input.section || 'Custom Modules';
  const rowsInSection = await db.ModuleConfig.findAll({ where: orgWhere(orgId, { section }), attributes: ['order'] });
  const maxOrder = rowsInSection.reduce((acc, r) => Math.max(acc, r.get('order') as number), 0);

  await db.ModuleConfig.create({
    key: fullKey,
    label: input.label,
    desc: 'Custom module',
    icon: input.icon || 'wrench',
    href: `/modules/${input.key}`,
    section,
    order: maxOrder + 1,
    enabled: input.enabled,
    isCustom: true,
    visibleToRoles: ['superadmin', 'admin', 'manager'],
    organization_id: orgId
  } as never);
  await invalidateModules();
}

export async function removeCustomModuleTile(key: string): Promise<void> {
  await db.ModuleConfig.destroy({ where: orgWhere(await moduleOrgId(), { key: `custom:${key}` }) });
  await invalidateModules();
}
