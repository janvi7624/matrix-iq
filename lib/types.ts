import type { QuotationTermsChoice } from './quotationTerms';
import type { NumberSeriesPrefixes } from './numberSeries';
import type { ProposalDetails } from './quotationProposal';
// Type-only, so this stays a types file with no runtime dependency. The
// lead-origin list lives beside its labels in lib/leadSources.ts because the
// API routes and the client both need the values themselves, not just the type.
import type { LeadOrigin } from './leadSources';
// Same arrangement: the values live in lib/projectDepartmentOptions.ts
// because routes and client components need the list itself, not just the type.
import type { DepartmentAmounts, ProjectDepartment } from './projectDepartmentOptions';
import type { DepartmentProducts } from './projectDepartmentProducts';

export type { LeadOrigin, ProjectDepartment, DepartmentAmounts };

// Daily Report Management. Same arrangement as the three above: the module's
// ~15 record shapes live beside their own logic in lib/dailyReportTypes.ts
// (which a client component can import without pulling in Sequelize), and
// the handful other modules reference are re-exported here so this file
// stays the index of the app's record types.
export type {
  DailyReportSubmissionStatus,
  DailyReportLeaveClaimStatus,
  DailyReportWarningStatus,
  DailyReportRecord,
  DailyReportLeaveClaimRecord,
  DailyReportWarningRecord,
  DailyReportConfigRecord
} from './dailyReportTypes';

export type DomainKey = 'av' | 'robotics' | 'ai' | 'si' | 'visitiq';

export type AvProjectType = 'standee' | 'led' | 'interactive-panel' | 'conference' | 'cables' | 'av-solution';

export interface LineItem {
  description: string;
  /** Optional product picture, shown in an Image column on the PDF. */
  imageUrl?: string;
  qty: number | string;
  rate: number;
  amount: number;
  unit: string;
  // Carried through from CustomProduct.productId when this line came from
  // "+ Add from catalog" — see lib/calculations.ts's composeQuote and
  // lib/productManagerStore.ts, which reads it back out of the persisted
  // quotation to attribute value to the product's creator.
  productId?: string;
  /** Interior quotations only: this line's GST rate, and its GST after discount. */
  gstPercent?: number;
  gstAmount?: number;
}

export interface ProductGroup {
  label: string;
  start: number;
  end: number;
  // Optional sales note attached to this product — see CartItem.remark.
  remark?: string;
}

export interface DomainResult {
  label: string;
  domainKey: DomainKey;
  lineItems: LineItem[];
  subtotal: number;
  summary?: SummaryEntry[];
}

export interface CartItem extends DomainResult {
  id: number;
  // Optional free-text note a sales person can attach to this specific
  // product once it's in the quote (e.g. "customer requested faster
  // install"). Shown in the cart list and printed on the PDF/quotation record.
  remark?: string;
  /** Optional product picture — printed beside this product's first line on the PDF. */
  imageUrl?: string;
}

export interface Discount {
  id: number;
  label: string;
  type: 'percent' | 'flat';
  value: number;
}

export interface CustomProduct {
  id: number;
  /** Optional product picture for the PDF. */
  imageUrl?: string;
  name: string;
  description: string;
  unit: string;
  qty: number;
  price: number;
  remarks: string;
  // Set only when this line item was added via "+ Add from catalog"
  // (CustomProductsList's onAddFromCatalog) — lets the Product Manager
  // rollup (lib/productManagerStore.ts) trace a quotation line back to the
  // catalog Product, and from there to who created it. Absent for a freely
  // typed custom line item, which has no catalog product to link to.
  productId?: string;
}

export interface SiItem {
  id: number;
  name: string;
  qty: number;
  price: number;
}

export interface Totals {
  // Already-marked-up figure — subtotal is the sum of what's actually
  // displayed (each line item's rate/amount is pre-scaled by markup), so
  // there's no separate "markup amount" left to report.
  subtotal: number;
  markup: number;
  discountTotal: number;
  preGstTotal: number;
  gstAmount: number;
  total: number;
}

export interface SummaryEntry {
  label: string;
  value: string;
  highlight?: boolean;
}

export interface QuotationDetails {
  quotationNumber: string;
  preparedBy: string;
  preparedByPhone: string;
  preparedByEmail: string;
  // '' means "use the logged-in creator" (server default) — only set to
  // someone else's id when a Khushi/Maulik-style delegated user picks a
  // different team member as Prepared By. See lib/quotationOnBehalf.ts.
  preparedByUserId: string;
  clientName: string;
  clientCompany: string;
  clientEmail: string;
  clientPhone: string;
  clientAddress: string;
  projectVertical: string;
  validityDays: number;
  /** Tick = the quoted price already covers delivery. */
  freightIncluded: boolean;
  /** Tick = the quoted price already covers installation. */
  installationIncluded: boolean;
  /** Overrides the standard "Standard delivery period: ..." T&C line when set. */
  deliveryPeriod: string;
  /** Overrides the standard "Warranty will be guided by..." T&C line when set. */
  warrantyTerms: string;
  /** Un-ticked standard terms + the rep's custom terms (lib/quotationTerms.ts). */
  terms: QuotationTermsChoice;
}

export interface CostInputs {
  installationCost: number;
  fabricationCost: number;
  scaffoldingCost: number;
  markupPercent: number;
}

// Roles are admin-defined from the UI (see lib/roleStore.ts / Role Management)
// — this is a plain string key matching RoleRecord.key, not a fixed union.
// Six built-in system roles are always seeded and keep these exact keys so
// every pre-existing role check in the app keeps working unchanged:
// superadmin: full rights (manage users incl. delete, view/delete quotation history, exports).
// admin: can create/edit users and view quotation history, but cannot delete users or quotations.
// manager: same broad visibility as admin across the sales-project pipeline (projects, demos,
//   approvals, etc.) — added for the Sales/Technical/Manager permission split, not a user-management role.
// technical: retired (Sept 2026) — merged into TMS's "engineer" role, which now also covers
//   the old technical-team CRM duties (demo-request technical approval, Sales project
//   assignment eligibility, marketing technical review). See lib/roleStore.ts's 'engineer'
//   seed entry and every `role === 'engineer'` check across app/api/demo-schedule,
//   app/api/marketing-requests, app/api/projects, lib/projectStore.ts, lib/technicalRoster.ts.
// backoffice: prepares/dispatches/closes Delivery Challans once a demo request clears manager
//   approval; same own-scoped general visibility as "user"/"technical", but with Back Office
//   module access.
// user: can only use the calculator to create quotations; no history or user-management access.
// Any additional role an admin creates in Role Management is just another string key here,
// with its own isPrivileged tier and permission matrix (see RoleRecord below).
export type UserRole = string;

// active: can log in normally. inactive: login is blocked (verifyLogin rejects it) —
// used instead of deleting an account so history/attribution (created_by, audit log,
// etc.) stays intact for someone who's left or is on leave.
export type UserStatus = 'active' | 'inactive';

/**
 * Partner Portal — the external partner company master.
 *
 * pending   : created, invitation not yet accepted. Cannot sign in.
 * active    : the only status that may use the portal.
 * suspended : temporarily cut off (payment, compliance, dispute). Reversible;
 *             every record is retained and reappears on reactivation.
 * inactive  : the relationship has ended. Same effect as suspended at the
 *             access layer — kept separate so "paused" and "over" are
 *             distinguishable in reporting rather than collapsed into one
 *             ambiguous flag.
 *
 * Checked live on every partner request (lib/partnerContext.ts), never from
 * the session token, so a status change takes effect immediately.
 */
export type PartnerStatus = 'pending' | 'active' | 'suspended' | 'inactive';

// Who maintains PAN, bank details and website: 'partner' lets the partner
// fill/edit them themselves on their own portal login (app/partner/profile);
// 'internal' keeps them admin/RM-only, entered on the Partner Detail page.
// Chosen once at creation (PartnerCreateView's checkbox) but editable later —
// see lib/partnerStore.ts's updatePartner.
export type PartnerFinancialDetailsScope = 'partner' | 'internal';

export interface PartnerRecord {
  id: string;
  partner_code: string;
  company_name: string;
  contact_person: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  country: string;
  gst_number: string;
  status: PartnerStatus;
  // Same vocabulary as ProjectRecord.departments — see lib/projectDepartmentOptions.ts.
  departments: string[];
  product_categories: string[];
  territory: string[];
  relationship_manager_id: string;
  // Resolved for display; '' when no RM is assigned or the account is gone.
  relationship_manager_name: string;
  notes: string;
  website: string;
  pan_number: string;
  bank_account_name: string;
  bank_account_number: string;
  bank_ifsc_code: string;
  bank_name: string;
  financial_details_scope: PartnerFinancialDetailsScope;
  /** Who created the account, and therefore approves its onboarding documents. */
  created_by: string;
  created_by_name: string;
  /**
   * When the last onboarding document was approved. '' means onboarding is
   * incomplete: the partner may sign in but reaches only /partner/onboarding.
   * Partners that predate onboarding were backfilled to their created_at.
   */
  onboarded_at: string;
  /** Onboarding approval chain — see lib/partnerApprovalChain.ts. */
  approval_stage: 'sales' | 'accounts' | 'admin' | 'approved' | null;
  approval_trail: { stage: 'sales' | 'accounts' | 'admin'; decision: 'approved' | 'rejected'; by_id: string; by_name: string; at: string; remarks: string }[];
  created_at: string;
  updated_at: string;
}

export interface UserRecord {
  id: string;
  username: string;
  passwordHash: string;
  name: string;
  phone: string;
  email: string;
  role: UserRole;
  employeeId: string;
  department: string;
  designation: string;
  /**
   * Who this person reports to, overriding their DEPARTMENT manager for
   * request routing and manager visibility. '' — the normal case — means
   * the department manager, which is how it worked before this existed.
   * See lib/reportingManagers.ts.
   */
  reportingManagerId: string;
  location: string;
  birthday: string;
  dateOfJoining: string;
  status: UserStatus;
  createdAt: string;
  lastLoginAt: string;
  // True only for accounts created via bulk employee import until the
  // employee changes their temporary password (see lib/auth.ts, proxy.ts).
  mustChangePassword: boolean;
}

export type PublicUser = Omit<UserRecord, 'passwordHash'>;

// Append-only login attempt log — separate from the Back Office audit log
// since it's keyed by username/pre-session rather than by entity id.
export interface LoginHistoryEntry {
  id: string;
  username: string;
  at: string;
  success: boolean;
  ip: string;
}

// draft: saved but not yet finalized. sent: PDF generated/handed to client (default on save).
// approved/rejected: client decision recorded manually. "Expired" isn't stored — it's computed
// from validity_days vs created_at whenever status is still 'sent' (see quotationStore.ts).
export type QuotationStatus = 'draft' | 'sent' | 'approved' | 'rejected';
export type QuotationEffectiveStatus = QuotationStatus | 'expired';

export interface QuotationRecord {
  id: string;
  quotation_number: string;
  created_at: string;
  project_id: string;
  created_by: string;
  /**
   * The sales person this quotation belongs to: the OWNER of the linked
   * project (lib/projectSalesOwner.ts — a project's sales person is its
   * created_by; its sales_person column is only a label). Resolved on the
   * list read path only, like ProjectRecord.last_remark — '' everywhere
   * else, and '' when the quotation has no project. Distinct from
   * created_by, which is whoever typed the quotation, and from prepared_by,
   * which is the snapshotted name on the document itself.
   */
  sales_person: string;
  // True when the linked project is already Won or Lost — the deal is
  // decided, so the quotation no longer needs follow-up. Set server-side
  // (lib/quotationStore.ts attachSalesPersons / dashboard read).
  project_closed?: boolean;
  status: QuotationStatus;
  // Set the moment status flips to 'approved'/'rejected', cleared if it's
  // ever moved back to draft/sent. Drives the Quotation list's 90-day
  // auto-hide of closed quotes (lib/quotationVisibility.ts) alongside
  // 'expired' ones — same reasoning as ProjectRecord.closed_at.
  status_changed_at: string;
  prepared_by: string;
  prepared_by_phone: string;
  prepared_by_email: string;
  // The user prepared_by/_phone/_email were snapshotted from — '' when
  // there's no linked user (older quotations, or self-service quotations
  // created before this field existed). See lib/quotationOnBehalf.ts.
  prepared_by_user_id: string;
  client_name: string;
  client_company: string;
  client_email: string;
  client_phone: string;
  client_address: string;
  project_vertical: string;
  domain_summary: string;
  products_summary: string;
  products_json: string;
  subtotal: number;
  markup_percent: number;
  discount_total: number;
  gst_amount: number;
  total: number;
  validity_days: number;
  /** Quoted price already covers delivery; drives the PDF note. */
  freight_included: boolean;
  /** Quoted price already covers installation; drives the PDF note. */
  installation_included: boolean;
  /** Overrides the standard delivery-period T&C line when set; '' = standard wording. */
  delivery_period: string;
  /** Overrides the standard warranty T&C line when set; '' = standard wording. */
  warranty_terms: string;
  /** Per-quotation T&C choice (lib/quotationTerms.ts). */
  terms: QuotationTermsChoice;
  last_follow_up_at: string;
  follow_up_notes_json: string;
  // Quotation versioning (section 23) — '' / 0 for an original quotation.
  // A revision points original_quotation_id at the ROOT original's id (not
  // the previous revision), so "every version of QT-00123" is one filter.
  // quotation_number for a revision is the root's number with a .01/.02/...
  // suffix appended; the root's own quotation_number/fields are never edited.
  original_quotation_id: string;
  revision_number: number;
  revision_reason: string;
  // Partner Portal — resolved for display, not stored on the quotation.
  // Empty / false on an ordinary direct quotation, which is what tells the
  // UI to render no share control. See attachPartnerShareState in
  // lib/quotationStore.ts.
  partner_id?: string;
  partner_name?: string;
  shared_with_partner?: boolean;
  // Project / Tender Proposal (lib/quotationProposal.ts). '' and null on a
  // Standard or Custom quotation, which price line items instead.
  proposal_kind: 'project' | 'tender' | 'modular' | '';
  proposal: ProposalDetails | null;
}

// Lead-temperature tag captured at registration and revisited on every update.
export type VisitStage = 'hot' | 'warm' | 'cold';

// One entry in a site visit's ongoing project log — added after the initial
// registration, e.g. "team went back, here's what's changed since".
export interface SiteVisitUpdateEntry {
  id: string;
  updated_at: string;
  updated_by: string;
  team_technical: string[];
  team_sales: string[];
  project_details: string;
  ongoing_activities: string;
  remarks: string;
}

export interface SiteVisitRecord {
  id: string;
  created_at: string;
  created_by: string;
  project_id: string;
  company_name: string;
  contact_person: string;
  client_email: string;
  client_phone: string;
  location: string;
  visit_date: string;
  team_technical: string[];
  team_sales: string[];
  purpose: string;
  category: DomainKey | '';
  products_interested: string[];
  visit_details: string;
  image_urls: string[];
  action_plan: string;
  reminder_date: string;
  stage: VisitStage | '';
  status: 'open' | 'closed';
  remarks: string;
  updates: SiteVisitUpdateEntry[];
  updated_at: string;
}

// Back Office workflow (see lib/domainLeads.ts for the informational lead
// label): Sales creates a request (draft or straight to pending_technical) →
// assigned Technical person approves/rejects/reschedules availability →
// Manager approves/rejects/modifies → approved requests move to Back Office,
// which generates a Delivery Challan, dispatches materials, and — once the
// demo happens and materials come back — verifies and closes the DC.
export type DemoRequestStatus =
  | 'draft'
  | 'pending_technical'
  | 'pending_manager'
  | 'pending_backoffice'
  // Manager-approved VIRTUAL demo: nothing to dispatch, so it waits here for
  // its date instead of going to Back Office. Onsite demos never take this
  // status, which is also what keeps virtual ones out of the DC queue.
  | 'ready_for_demo'
  | 'dc_generated'
  | 'material_dispatched'
  | 'demo_completed'
  | 'material_returned'
  | 'dc_closed'
  | 'cancelled';

export type DemoPriority = 'low' | 'medium' | 'high';

// How the demo is given. 'virtual' means remote — no equipment leaves the
// office, so no delivery challan, dispatch or return applies to it.
export type DemoMode = 'onsite' | 'virtual';

// Filled in after the demo actually happens — separate from `status` (the
// approval/fulfillment pipeline above it).
export type DemoOutcome = 'successful' | 'need_followup' | 'pending_decision' | 'cancelled' | '';

export interface DemoProductLine {
  product: string;
  quantity: number;
}

export interface DemoTechnicalApproval {
  decision: 'approved' | 'rejected' | 'reschedule' | '';
  availability: 'available' | 'not_available' | '';
  remarks: string;
  expected_arrival_time: string;
  decided_by: string;
  decided_at: string;
  /**
   * Recorded without this person acting, because Demo Approval Sync was on
   * and the other side approved first. decided_by names whoever's approval
   * triggered it, so the audit trail still points at a real action.
   */
  synced?: boolean;
}

export interface DemoManagerApproval {
  decision: 'approved' | 'rejected' | 'modified' | '';
  remarks: string;
  reassigned_engineer: string;
  decided_by: string;
  decided_at: string;
  /** Same as DemoTechnicalApproval.synced, for the manager side. */
  synced?: boolean;
}

export interface DemoScheduleRecord {
  id: string;
  created_at: string;
  created_by: string;
  /** Display name of the requester, resolved on read (optional: not stored). */
  created_by_name?: string;
  project_id: string;
  quotation_id: string;
  client_name: string;
  company: string;
  location: string;
  mode: DemoMode;
  product_domains: DomainKey[];
  products_demonstrated: string[];
  products_required: DemoProductLine[];
  priority: DemoPriority;
  assigned_technical_person: string;
  // Real FK to the assigned person's user account — assigned_technical_person
  // (above) stays a dual-written display/back-compat name string, same
  // pattern as users.department/departmentId. Empty string when unset or on
  // demos created before this field existed.
  assigned_technical_person_id: string;
  technical_members: string[];
  scheduled_at: string;
  assigned_rep: string;
  status: DemoRequestStatus;
  technical_approval: DemoTechnicalApproval;
  manager_approval: DemoManagerApproval;
  /**
   * Demo Approval Sync is active for this demo — either the manager or the
   * assigned person can approve it alone. Resolved on read from the
   * approvers' per-manager setting, never stored on the demo.
   */
  approval_sync?: boolean;
  notes: string;
  // Post-demo report fields — filled in once the demo has taken place.
  demo_objective: string;
  outcome: DemoOutcome;
  customer_rating: number; // 0 = not rated, else 1-5
  key_queries: string;
  technical_challenges: string;
  unanswered_queries: string;
  suggested_next_action: string;
  next_follow_up_date: string;
  attachments: string[];
  // Partner Portal — resolved for display, '' on an internally-raised demo.
  // See attachPartner handling in lib/demoScheduleStore.ts.
  partner_id?: string;
  partner_name?: string;
}

export type TravelScheduleStatus =
  | 'draft'
  | 'submitted'
  | 'manager_approved'
  | 'hr_reviewed'
  | 'admin_approved'
  | 'ticket_booking'
  | 'hr_final_verification'
  | 'completed'
  | 'changes_requested';

export interface TravelScheduleRecord {
  id: string;
  created_at: string;
  created_by: string;
  request_code: string;
  status: TravelScheduleStatus;
  origin: string;
  destination: string;
  start_date: string;
  end_date: string;
  required_arrival_time: string;
  expected_departure_time: string;
  purpose: string;
  purpose_other: string;
  mode_of_travel: string;
  linked_client: string;
  project_id: string;
  project_name: string;
  // Full list — a single trip can cover multiple projects at the
  // destination. project_id/project_name above stay in sync with the first
  // entry for back-compat (e.g. the ticket-filename helper).
  project_ids: string[];
  project_names: string[];
  // Free-text, optional — the employee's own suggested flight/train/cab for
  // accounts to consider when booking. Never required.
  travel_suggestion: string;
  // Stage 2: Department Manager
  manager_id: string;
  manager_name: string;
  manager_action_at: string;
  manager_remarks: string;
  // Stage 3: HR Review
  hr_reviewer_id: string;
  hr_reviewer_name: string;
  hr_reviewed_at: string;
  hr_remarks: string;
  hr_documents: string[];
  estimated_cost: number;
  // Stage 4: Admin Review
  admin_reviewer_id: string;
  admin_reviewer_name: string;
  admin_reviewed_at: string;
  admin_remarks: string;
  // Stage 5: Accounts (Ticket Booking)
  accounts_handler_id: string;
  accounts_handler_name: string;
  accounts_completed_at: string;
  booking_details: string;
  ticket_documents: string[];
  actual_cost: number;
  // Stage 6: HR Final Verification
  hr_final_verifier_id: string;
  hr_final_verifier_name: string;
  hr_final_verified_at: string;
  hr_final_remarks: string;
  // Companions (existing app-user pickers)
  companion_ids: string[];
  companion_names: string[];
  // Co-travellers — arbitrary people, not necessarily app users
  co_travellers: TravelCoTraveller[];
  hotel_accommodation: TravelHotelRequest | null;
  advance_request: TravelAdvanceRequest | null;
  // Change request
  change_request_remarks: string;
  change_requested_by: string;
}

export interface TravelCoTraveller {
  name: string;
  contact: string;
  origin: string;
  destination: string;
  travelDate: string;
}

export interface TravelHotelRequest {
  required: boolean;
  preferredArea: string;
  suggestedHotel: string;
  location: string;
  checkInDate: string;
  checkOutDate: string;
  numberOfGuests: number;
  additionalRequirement: string;
}

export interface TravelAdvanceRequest {
  required: boolean;
  requestedAmount: number;
  remark: string;
}

// ---------------------------------------------------------------------------
// Reimbursement — monthly expense reimbursement entries
// ---------------------------------------------------------------------------
export interface ReimbursementRecord {
  id: string;
  created_at: string;
  created_by: string;
  creator_name: string;
  date: string;
  description: string;
  employee_ids: string[];
  employee_names: string[];
  guest_names: string[];
  from_location: string;
  to_location: string;
  kilometers: number;
  amount: number;
  mode_of_payment: string;
  amount_in_words: string;
  attachment_urls: string[];
  is_admin_entry: boolean;
  admin_note: string;
  admin_total_amount: number;
  admin_split_count: number;
}

export type ReimbursementSheetStatus =
  | 'draft'
  | 'submitted'
  | 'manager_approved'
  | 'manager_change_requested'
  | 'hr_approved'
  | 'hr_change_requested'
  | 'payment_done';

// Accounts Payment Queue (lib/accountsPaymentStore.ts) — a read-time
// aggregation over 4 existing source records, not a new copied table. See
// the plan doc for why: ReimbursementSheet/TmsBomRequest/TravelSchedule keep
// their own existing status columns untouched (a Hold is an overlay, not a
// new status value); only Admin Expense (Reimbursement.is_admin_entry rows)
// and Office Operation Expense gained real payment_status columns, since
// neither had any payment-tracking concept before this.
export type PaymentSource = 'reimbursement_sheet' | 'admin_expense' | 'office_expense' | 'bom_request' | 'travel_schedule' | 'tms_procurement';
export type PaymentQueueStatus = 'payment_required' | 'on_hold' | 'paid';

export interface PaymentQueueItem {
  paymentId: string; // `${source}:${sourceId}`
  source: PaymentSource;
  sourceId: string;
  sourceLabel: string;
  payee: string;
  description: string;
  amount: number;
  department: string;
  requestedBy: string;
  approvedBy: string;
  approvedAt: string | null;
  // Computed (approvedAt + a disclosed payment-SLA policy), never a stored
  // deadline — none of the 4 sources has a real due-date field, and
  // fabricating a per-record date would misrepresent it as fact.
  dueDate: string | null;
  status: PaymentQueueStatus;
  paidAt: string | null;
  paidBy: string | null;
  paymentMethod: string | null;
  paymentReference: string | null;
  holdReason: string | null;
  createdAt: string;
  /** Approval steps of the request, in order, where the source records them (lib/reimbursementTimeline.ts). */
  timeline?: TimelineStep[];
}

/** One approval step, as components/StageTimeline.tsx shows it. */
export interface TimelineStep {
  label: string;
  state: 'done' | 'current' | 'returned' | 'skipped' | 'later';
  /** The word on the step's badge: Approved, Waiting, Not needed… */
  status: string;
  /** One line saying where the request is. On the current or returned step only. */
  headline?: string;
  at: string | null;
  by?: string | null;
  note?: string | null;
}

// One line item inside an Office Operation Expense monthly sheet, as shown
// in the Accounts payment detail — the sheet itself is the PaymentQueueItem
// (one per calendar month, the same unit the Office Operation Expense
// module's own register/Excel export uses), not each individual entry.
export interface OfficeExpenseSheetEntry {
  id: string;
  date: string;
  usecase: string;
  usecaseDetail: string;
  itemName: string;
  itemSubNames: string[];
  itemQty: number | null;
  amount: number;
  description: string;
  remarks: string;
  createdBy: string;
}

// One line item inside an Admin Expense monthly sheet, as shown in the
// Accounts payment detail — the sheet itself is the PaymentQueueItem (one
// per calendar month, mirroring how Office Operation Expense is presented),
// not each individual batch/employee-split row.
export interface AdminExpenseSheetEntry {
  id: string;
  date: string;
  expenseType: string;
  amount: number;
  employeeName: string;
}

export interface PaymentSummary {
  pendingCount: number;
  pendingAmount: number;
  dueTodayAmount: number;
  overdueAmount: number;
  paidThisMonthAmount: number;
}

export interface ReimbursementSheetRecord {
  id: string;
  created_by: string;
  creator_name: string;
  creator_employee_id: string;
  creator_department: string;
  creator_designation: string;
  sheet_code: string;
  month: number;
  year: number;
  status: ReimbursementSheetStatus;
  submitted_at: string | null;
  manager_id: string | null;
  manager_name: string | null;
  manager_action_at: string | null;
  manager_remarks: string | null;
  hr_reviewer_id: string | null;
  hr_reviewer_name: string | null;
  hr_reviewed_at: string | null;
  hr_remarks: string | null;
  accounts_handler_id: string | null;
  accounts_handler_name: string | null;
  accounts_completed_at: string | null;
  accounts_remarks: string | null;
  payment_reference: string | null;
  change_request_remarks: string | null;
  change_requested_by: string | null;
  created_at: string;
  total_amount: number;
  total_in_words: string;
  entry_count: number;
}

// The effective submission-window cutoff for one (year, month) — either the
// admin-configured global default (AppConfig.reimbursementDeadlineDay) or a
// one-off extension for that specific period. See lib/reimbursementDeadlineStore.ts.
export interface ReimbursementDeadlineInfo {
  year: number;
  month: number;
  day: number | null; // null = no deadline enforced
  extended: boolean;
  extendedByName: string;
  // Server-computed for the requesting viewer (HR department manager, or
  // admin/superadmin) — the client uses this to decide whether to show the
  // "Extend" control at all, rather than duplicating the HR-membership
  // check itself.
  canExtend: boolean;
}

// ---------------------------------------------------------------------------
// Marketing Requests — any employee asks the Marketing team for something
// (brochure, banner, social post, video, etc.); a reviewer (Manager+, or a
// role explicitly granted the "approve" capability on this module — see
// lib/permissions.ts's isModuleActionAllowed) commits a delivery timeline
// that then becomes permanently locked. There is no edit/override path for
// `timeline` anywhere in the app once it's set — see set-timeline route.
// ---------------------------------------------------------------------------

export const MARKETING_PRODUCT_CATEGORIES = [
  'AV',
  'Robotics',
  'AI Video Analytics (Video Management System)',
  'System Integration',
  'VisitIQ VMS (Visitor Management System)',
  'R&D',
  // Non-technical collateral — festival banners, generic social posts, event
  // collateral with no product spec behind it. See
  // lib/marketingRequestHelpers.ts's isTechnicalMarketingCategory: a request
  // tagged 'Other' skips the mandatory Technical Review step entirely.
  'Other'
] as const;
export type MarketingProductCategory = (typeof MARKETING_PRODUCT_CATEGORIES)[number] | string;

export type MarketingRequestType =
  | 'brochure_flyer'
  | 'social_media'
  | 'banner_standee'
  | 'video_reel'
  | 'email_campaign'
  | 'website_update'
  | 'product_photography'
  | 'event_collateral'
  | 'other';

export type MarketingRequestPriority = 'low' | 'medium' | 'high' | 'urgent';

export type MarketingRequestStatus =
  // Saved by the requester but not sent — nobody else sees it, nobody is
  // assigned or notified until it is submitted (lib/entryDraft.ts).
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'marketing_in_progress'
  | 'pending_technical_review'
  | 'technical_approved'
  | 'tech_changes_requested'
  | 'marketing_final_review'
  | 'completed'
  | 'timeline_set'
  | 'in_progress'
  | 'waiting_info'
  | 'ready_for_review'
  | 'rejected'
  | 'cancelled';

export interface MarketingRequestTimeline {
  expectedDeliveryDate: string;
  setBy: string;
  setAt: string;
  remarks: string;
}

/** Marketing's proposed new deadline, waiting for the requester's answer. */
export interface MarketingDeadlineProposal {
  date: string; // 'YYYY-MM-DD'
  reason: string;
  by: string; // username
  byName: string;
  at: string; // ISO
}

export interface MarketingRequestComment {
  id: string;
  at: string;
  by: string;
  text: string;
}

export interface MarketingRequestRecord {
  id: string;
  created_at: string;
  created_by: string;
  creator_name?: string;
  // Partner origin. Empty on every internal request. Present means the
  // request was raised through the Partner Portal, and the internal list
  // badges and filters on it — see components/MarketingRequestsView.tsx.
  partner_id?: string;
  partner_company?: string;
  partner_code?: string;
  updated_at: string;
  project_id: string;
  // Marketing member working on this ticket
  assigned_to: string;
  assigned_to_id?: string;
  assigned_to_name?: string;
  // Selected technical team reviewer
  technical_member_id: string;
  technical_member_username: string;
  technical_member_name: string;
  title: string;
  product_category: MarketingProductCategory;
  request_type: MarketingRequestType;
  /** All kinds of collateral requested (multi-select). Read via requestTypesOf(). */
  request_types?: MarketingRequestType[];
  description: string;
  additional_info: string;
  priority: MarketingRequestPriority;
  needed_by_date: string;
  attachments: string[];
  status: MarketingRequestStatus;
  // Marketing workspace & technical handoff
  marketing_prepared_content: string;
  marketing_attachments: string[];
  marketing_remarks: string;
  technical_instructions: string;
  // Technical review feedback
  technical_review_decision: 'approved' | 'changes_requested' | '';
  technical_remarks: string;
  technical_reviewed_at: string;
  technical_reviewed_by: string;
  // Assignment acceptance — set to 'pending' whenever the Marketing Manager
  // assigns/reassigns this to a marketing member; that member must accept
  // before they can act on it (send-to-technical, final-submission, or
  // self-progress the status). Declining bounces it back to 'submitted' and
  // clears the assignment so the manager can pick someone else. A member
  // claiming an unassigned ticket themselves (status route's 'claim'/'start'
  // actions) never goes through this gate — choosing to claim it already is
  // their availability confirmation.
  assignment_status: 'pending' | 'accepted' | 'declined' | '';
  assignment_decline_reason: string;
  // Final submission to original requester
  final_submission_notes: string;
  final_submission_files: string[];
  // Legacy / metadata fields
  timeline: MarketingRequestTimeline | null;
  deadline_proposal: MarketingDeadlineProposal | null;
  rejection_reason: string;
  completion_notes: string;
  delivered_files: string[];
  comments: MarketingRequestComment[];
}

// ---------------------------------------------------------------------------
// Sales Project Workflow — a Project is the master record every stage below
// (Site Visit, Quotation, Demo, Customer Response, Negotiation, PO,
// Installation) attaches to via project_id, so a project's full history can
// be reconstructed and shown as one timeline.
// ---------------------------------------------------------------------------

// The stage vocabulary. Postgres cannot drop an enum value, so retired
// stages stay here as long as real projects still carry them — see
// lib/salesStageRules.ts, which owns which of these are live pipeline
// stages, which are retired, and which need a human to re-grade them.
//
// 'prospect' is the current spelling of 'cold_call' (both are accepted
// while the old value survives in the enum) and 'commit' is new.
export const PROJECT_STAGES = [
  'prospect',
  'cold_call',
  'catalogue_offered',
  'site_visit',
  'quotation',
  'demo',
  'customer_response',
  'negotiation',
  'commit',
  'po_received',
  'installation',
  'completed',
  'closed_lost'
] as const;
export type ProjectStage = (typeof PROJECT_STAGES)[number];

export type ProjectStatus = 'active' | 'on_hold' | 'won' | 'lost';
export type ProjectPriority = 'low' | 'medium' | 'high';

export interface ProjectTimelineEvent {
  id: string;
  at: string;
  by: string;
  stage: ProjectStage | 'created';
  label: string;
  remarks: string;
}

export interface ProjectNote {
  id: string;
  at: string;
  by: string;
  text: string;
}

export interface ProjectRecord {
  id: string;
  created_at: string;
  created_by: string;
  // Primary "Client Representative Name" (the create/edit forms label it
  // that way; the column name is unchanged to avoid a data-moving rename).
  client_name: string;
  company: string;
  // Optional alternate contact's name + phone — no longer a primary field.
  contact_person: string;
  alt_contact_phone: string;
  phone: string;
  email: string;
  address: string;
  sales_person: string;
  // Resolved display name for sales_person/created_by — see
  // lib/projectStore.ts's toRecord. Use this for anything shown to a
  // person; sales_person itself is free text that usually holds a
  // username, not a name (see lib/projectSalesOwner.ts).
  sales_person_name: string;
  // Where this project/contact originated (referral, website, cold call...) —
  // carried over from the retired CRM module (section 23), which had this as
  // its one distinct field beyond what Projects already tracked.
  source: string;
  status: ProjectStatus;
  stage: ProjectStage;
  // Set the moment status flips to 'won'/'lost' (see lib/projectStore.ts's
  // update() and appendProjectTimeline()), cleared if it's ever reopened
  // back to active/on_hold. Drives the Projects list's 90-day auto-hide of
  // closed deals (lib/projectVisibility.ts) — a dedicated timestamp instead
  // of reusing updated_at, since a later edit (a note, a remark) on an
  // already-closed project must not reset that clock.
  closed_at: string;
  // Cold Call stage's own sub-detail — whether the initial cold call was
  // responded to. '' until the call has actually been logged.
  cold_call_responded: 'yes' | 'no' | '';
  priority: ProjectPriority;
  expected_closing_date: string;
  next_follow_up_date: string;
  remarks: string;
  // The sales person's own gut-feel estimate (0-100) of the chance this
  // project closes — set at creation, editable later from Overview. ''
  // means no estimate has been given (never 0 by default — 0% is a real,
  // deliberate estimate, not "unset").
  /**
   * DERIVED on read from the stage, never stored — see
   * lib/salesStageRules.ts resolveClosingPercent. '' means genuinely
   * unknown (a retired stage awaiting re-triage) and must NOT be read as
   * zero: those projects carry real pipeline value.
   */
  closing_probability_percent: number | '';
  /** Where the number above came from, so the UI can mark an override. */
  closing_percent_source: 'status' | 'override' | 'stage' | 'unknown';
  /** The hand-typed figure from before Closing % was derived. '' = none. */
  legacy_closing_percent: number | '';
  closing_percent_override: number | '';
  closing_percent_override_reason: string;
  closing_percent_override_by: string;
  closing_percent_override_at: string;
  expected_po_date: string;
  confirmed_by_contact: string;
  lost_reason: string;
  quote_value: number | '';
  quotation_date: string;
  /** When the project entered its CURRENT stage. Drives Days in Stage. */
  stage_entered_at: string;
  // Mandatory on manual creation (app/api/projects/route.ts) — '' only for
  // an auto-created-from-lead project awaiting the assignee to fill it in
  // (see lib/leadProjectAutomation.ts and ProjectRecord.lead_confirmation_status).
  approx_price: number | '';
  notes: ProjectNote[];
  attachments: string[];
  // Stages this project has been marked as not applicable — a virtually-given
  // demo means no Site Visit, and that is recorded rather than left looking
  // unfinished. Never includes the stage the project is currently on.
  skipped_stages: ProjectStage[];
  // Delivery department(s) this deal belongs to — see
  // lib/projectDepartmentOptions.ts. Several when the deal spans departments;
  // empty on projects created before the field existed (nothing backfills).
  departments: ProjectDepartment[];
  // How much of approx_price belongs to each of those departments — the 27L
  // of a 50L AI+AV deal that is AI's. Empty for a single-department project,
  // which has nothing to divide (departmentValueOf falls back to the full
  // approx_price there).
  department_amounts: DepartmentAmounts;
  // Product Manager products picked per department (+ an "Other" free text) —
  // see lib/projectDepartmentProducts.ts. {} on projects predating the field.
  department_products: DepartmentProducts;
  /** Outside team doing the technical work (lib/externalTechnicalTeam.ts). */
  external_technical_team?: import('./externalTechnicalTeam').ExternalTechContact[];
  timeline: ProjectTimelineEvent[];
  updated_at: string;
  // Project Lead / Mentor — mandatory on every new project (one of the fixed
  // leads in lib/projectLeadOptions.ts). '' only on a project that predates the
  // field, or one auto-created from a lead that's still awaiting its assignee.
  // The lead sees this project in their own Project Dashboard too (see
  // lib/projectStore.ts resolveOwnerWhere). _name is display-only, resolved on
  // read like assigned_technical_person_name.
  project_lead_id: string;
  project_lead_name: string;
  // Distribution vs Project deal — what the Project Lead default follows
  // (lib/projectLeadOptions.ts). '' on a project that predates the field.
  opportunity_type: 'distribution' | 'project' | '';
  // Intake fields (lib/indiaLocations.ts drives state/city; the tender block
  // is only filled when source is 'GeM / Tender', referral_name only when
  // source is 'Referral'). '' throughout for a project that predates them.
  project_name: string;
  // Plain-language explanation of the project, written by Sales so the
  // technical team understands it on handover. Required before Won — see
  // lib/salesStageRules.ts's STATUS_GATES. '' until written.
  project_brief: string;
  state: string;
  city: string;
  referral_name: string;
  tender_capex: number | '';
  tender_opex: number | '';
  tender_ref_number: string;
  tender_name: string;
  tender_deadline: string;
  tender_estimated_value: number | '';
  tender_pbg: string;
  tender_emd: number | '';
  payment_terms: string;
  // The PRIMARY technical person — the first one ever assigned, kept for
  // every existing reader that only shows one name (dashboards, TMS handoff,
  // lifecycle emails). A project can now have more than one technical
  // person at once; the full, equal list is assigned_technical_people below
  // (lib/projectTechnicalRequest.ts) — these two never disagree about
  // WHETHER someone is assigned, only about showing one name vs. all of them.
  assigned_technical_person_id: string;
  assigned_technical_person_name: string;
  // Every CURRENTLY assigned technical person, all equal — populated only by
  // findProjectById (the project detail fetch); every list/dashboard read
  // (listLight, list, readAll) leaves this [] since those views only ever
  // showed the primary name above. See lib/projectTechnicalRequest.ts.
  assigned_technical_people: { id: string; username: string; name: string }[];
  // See lib/tmsHandoff.ts — links to the TMS project auto-created/kept in
  // sync when assigned_technical_person_id is set.
  tms_project_id: string;
  // Lead -> Project automation overlay (lib/leadProjectAutomation.ts) — ''
  // for every normal, manually-created project. `status` itself is never
  // touched by this feature.
  lead_confirmation_status: 'pending_confirmation' | 'confirmed' | '';
  // Project Lead / Mentor approval (lib/projectMentorApproval.ts) — 'pending'
  // blocks closing as won/lost/on hold; '' = not required (older projects).
  mentor_approval_status?: 'pending' | 'approved' | '';
  mentor_approved_at?: string;
  // Partner Portal overlay — all '' on a direct (non-partner) project.
  // Read-only everywhere: set by lib/partnerProjectStore.ts, never by a
  // PATCH (see the readOnly flags in lib/projectStore.ts's FIELDS).
  partner_id: string;
  partner_submission_status: 'submitted' | 'info_requested' | 'approved' | 'rejected' | '';
  partner_reviewed_by: string;
  partner_reviewed_at: string;
  partner_review_remarks: string;
  // The partner's own estimate — NOT approx_price, which is Sales' vetted
  // figure and the one that feeds the forecast.
  partner_submitted_value: number | '';
  partner_expected_timeline: string;
  // Resolved for display on the internal Projects list / detail view.
  partner_name: string;
  partner_code: string;
  confirmed_by: string;
  confirmed_at: string;
  // Resolved display-only fields, populated ONLY by the Dashboard list read
  // path (GET /api/projects -> listLastRemarks) — the most recent Activity
  // Log entry that actually has a remark (stage-change-only entries with no
  // remark text are skipped). Empty everywhere else (e.g. project detail
  // fetch), same convention as assigned_technical_person_name.
  last_remark: string;
  last_remark_at: string;
  last_remark_by: string;
}

// ---------------------------------------------------------------------------
// Client Master — a read-only directory aggregated from Projects (+ their
// Quotations) at request time, see lib/clientMasterStore.ts. There is no
// underlying `clients` table; these shapes exist purely as the API's
// response contract.
// ---------------------------------------------------------------------------
export interface ClientContact {
  clientName: string;
  phone: string;
  email: string;
  altContactName: string;
  altContactPhone: string;
  projectId: string;
}

// A real person, resolved from Project.created_by (the "creator"
// association) — not the free-text sales_person string. Used for both
// "Whose Client" and Product Handler attribution.
export interface ClientOwner {
  id: string;
  username: string;
  name: string;
}

export interface ClientProductHandler {
  product: string;
  handledBy: string;
  handledByUsername: string;
}

// One project's summary for the Projects popover/drawer — deliberately no
// "project name" field: this app's Project model has no such column (a
// project IS the client engagement, not a separately-named thing), so
// there's nothing honest to show beyond its real status/stage/dates/owner.
export interface ClientProject {
  id: string;
  status: ProjectStatus;
  stage: ProjectStage;
  priority: ProjectPriority;
  createdAt: string;
  expectedClosingDate: string;
  ownerName: string;
  ownerUsername: string;
}

export interface ClientSummary {
  key: string;
  displayName: string;
  contacts: ClientContact[];
  productHandlers: ClientProductHandler[];
  projects: ClientProject[];
  projectCount: number;
  statusCounts: Record<string, number>;
  owners: ClientOwner[];
  remarks: string[];
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Project handover requests
// ---------------------------------------------------------------------------
export type ProjectHandoverStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface ProjectHandoverRecord {
  id: string;
  project_id: string;
  from_user_id: string;
  from_username: string;
  from_name: string;
  to_user_id: string;
  to_username: string;
  to_name: string;
  status: ProjectHandoverStatus;
  remarks: string;
  response_remarks: string;
  project_title: string;
  created_at: string;
  updated_at: string;
}

// A sales-side request for a technical person on a Sales project — nothing is
// assigned (no TMS project, no "assigned" email) until the requested engineer,
// their department manager, or an admin approves it. See
// lib/projectTechnicalRequest.ts.
export type ProjectTechnicalRequestStatus = 'pending' | 'approved' | 'declined' | 'withdrawn';

export interface ProjectTechnicalRequestRecord {
  id: string;
  project_id: string;
  requested_user_id: string;
  requested_name: string;
  requested_username: string;
  requested_department: string;
  requested_by_id: string;
  requested_by_name: string;
  requested_by_username: string;
  status: ProjectTechnicalRequestStatus;
  note: string;
  needed_by: string;
  decided_by_name: string;
  decided_at: string;
  assigned_user_id: string;
  assigned_name: string;
  response_remarks: string;
  created_at: string;
}

// The pending request as the project page shows it to the current viewer.
export interface ProjectTechnicalRequestView extends ProjectTechnicalRequestRecord {
  can_decide: boolean;
  // A department manager / admin approving may send someone else instead.
  can_reassign: boolean;
  can_withdraw: boolean;
}

export type CustomerResponseType = 'interested' | 'not_interested' | 'need_revision' | 'need_new_quotation' | 'budget_issue' | 'competitor' | 'other';

export interface CustomerResponseRecord {
  id: string;
  created_at: string;
  created_by: string;
  project_id: string;
  demo_id: string;
  feedback: string;
  response_type: CustomerResponseType | '';
  /** The typed-in answer when response_type is 'other'; '' otherwise. */
  response_other: string;
  expected_decision_date: string;
  remarks: string;
}

export interface NegotiationRecord {
  id: string;
  created_at: string;
  created_by: string;
  project_id: string;
  discussion_date: string;
  person: string;
  discussion: string;
  offer_given: string;
  discount: string;
  revised_price: number;
  expected_closure: string;
  remarks: string;
}

export interface PoRecord {
  id: string;
  created_at: string;
  created_by: string;
  project_id: string;
  po_number: string;
  po_date: string;
  amount: number;
  attachment_url: string;
  advance_received: number;
  payment_terms: string;
  remarks: string;
}

// Append-only record of every status-changing action across the Back Office
// workflow (demo approvals, DC lifecycle) — see lib/auditLogStore.ts.
export interface AuditLogEntry {
  id: string;
  at: string;
  by: string;
  role: UserRole;
  entity_type: 'demo' | 'delivery_challan' | 'custom_module' | 'lead' | 'quotation' | 'marketing_request' | 'user_import' | 'bulk_lead_import' | 'project' | 'department' | 'tms_project' | 'tms_task' | 'tms_bom_request' | 'tms_procurement' | 'travel_schedule' | 'reimbursement' | 'reimbursement_sheet' | 'meta_lead' | 'meta_integration' | 'employee_exit' | 'general_task' | 'attendance' | 'leave_request' | 'office_operation_expense' | 'daily_report' | 'daily_report_leave_claim' | 'daily_report_edit_request' | 'daily_report_warning' | 'daily_report_config' | 'back_office_monthly_summary' | 'partner' | 'partner_user' | 'material' | 'support_ticket' | 'partner_quotation_request' | 'festival_campaign' | 'employee_appreciation' | 'vendor_assessment' | 'po_register' | 'follow_up_sheet' | 'trash' | 'acquisition_prospect' | 'employee_asset' | 'asset_master' | 'asset_handler' | 'asset_room' | 'room_asset' | 'imd_catalogue' | 'imd_design' | 'hiring_job' | 'hiring_application' | 'hiring_connector' | 'hiring_settings';
  entity_id: string;
  action: string;
  previous_status: string;
  new_status: string;
  remarks: string;
  ip: string;
}

// In-app only — no email/SMS integration exists in this app. See
// lib/notificationStore.ts.
export interface NotificationRecord {
  id: string;
  created_at: string;
  title: string;
  body: string;
  type: string;
  entity_type: string;
  entity_id: string;
  is_read: boolean;
  // Resolved server-side (lib/notificationResolver.ts) — always a real,
  // navigable destination. Notifications whose entity_type/entity_id don't
  // resolve to one (unrecognized type, or the referenced record no longer
  // exists) are filtered out of the list before it ever reaches the client.
  href: string;
}

export type InstallationStatus = 'scheduled' | 'in_progress' | 'completed';

export interface InstallationRecord {
  id: string;
  created_at: string;
  created_by: string;
  project_id: string;
  installation_date: string;
  assigned_engineer: string;
  status: InstallationStatus;
  completion_report: string;
  client_signature: string;
  remarks: string;
}

// ---------------------------------------------------------------------------
// Back Office — Delivery Challan (DC). Generated once a demo request clears
// manager approval; tracks materials out, dispatch, and — after the demo —
// verified return and closure. See lib/deliveryChallanStore.ts.
// ---------------------------------------------------------------------------

export type DcStatus = 'prepared' | 'dispatched' | 'returned' | 'closed';

export interface DcLineItem {
  product: string;
  // Optional/skippable — no validation requires this to be filled in.
  hsnCode: string;
  serialNumber: string;
  quantity: number;
  // Set only by Back Office — shown on the generated PDF.
  price: number;
}

// One of the fixed example tags from the spec, or 'custom' for free text.
export type BackOfficeRemarkTag =
  | 'good_condition'
  | 'minor_scratch'
  | 'major_damage'
  | 'adapter_missing'
  | 'power_cable_missing'
  | 'wrong_serial_number'
  | 'packing_damaged'
  | 'custom';

export interface MaterialReturnChecklist {
  returned: boolean;
  condition: 'good' | 'minor_damage' | 'major_damage' | '';
  missing: boolean;
  damaged: boolean;
  accessories: {
    powerCable: boolean;
    remote: boolean;
    adapter: boolean;
    stand: boolean;
    packing: boolean;
  };
  serialNumberVerified: boolean;
  remarkTags: BackOfficeRemarkTag[];
  remarks: string;
}

export interface DeliveryChallanRecord {
  id: string;
  dc_number: string;
  created_at: string;
  created_by: string;
  project_id: string;
  /**
   * The linked project's display name, resolved on the read path only (like
   * ProjectRecord.project_lead_name) — there is no such column on
   * delivery_challans. Empty when there is no linked project, in which case
   * custom_project_name below is what to show.
   */
  project_name: string;
  // Set only when project_id is empty — a free-text project label Back
  // Office typed in for a manual DC with no real linked Project.
  custom_project_name: string;
  // Empty for a manual DC — Back Office creating one directly with no
  // Sales Request/approval chain behind it.
  demo_id: string;
  client_name: string;
  client_address: string;
  client_phone: string;
  items: DcLineItem[];
  /**
   * What the demo cost, recorded when the DC was closed. Empty string means
   * nothing was recorded — deliberately distinct from 0, which means someone
   * was asked and answered zero.
   */
  demo_cost_amount: number | '';
  issued_by: string;
  issued_by_phone: string;
  issued_date: string;
  expected_return_date: string;
  assigned_engineer: string;
  status: DcStatus;
  material_return: MaterialReturnChecklist;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// No-code admin configuration (section 19) — Application Configuration,
// Product Master, Module Manager, Custom Module Builder.
// ---------------------------------------------------------------------------

export interface NotificationTemplate {
  key: string;
  label: string;
  subject: string;
  body: string;
}

// Single JSON blob of business settings an Admin can edit without a code
// change — company/GST/bank details, tax, quotation T&Cs, and the DC number
// prefix. Notification templates are stored here too, but nothing actually
// sends email today (no SMTP integration exists) — they're plain text with
// {{placeholder}} tokens, ready for whenever that's wired up.
export interface AppConfig {
  companyName: string;
  companyLegalName: string;
  gstNumber: string;
  panNumber: string;
  addressLine1: string;
  addressLine2: string;
  addressLine3: string;
  contactPhone: string;
  contactEmail: string;
  website: string;
  bankAccountName: string;
  bankAccountNumber: string;
  bankIfsc: string;
  bankName: string;
  bankBranch: string;
  currencyCode: string;
  currencySymbol: string;
  defaultTaxPercent: number;
  taxLabel: string;
  quotationTerms: string[];
  dcNumberPrefix: string;
  /** The prefix in use for every other number series (lib/numberSeries.ts). */
  numberSeries: NumberSeriesPrefixes;
  notificationTemplates: NotificationTemplate[];
  // The default person new Marketing Requests are assigned to — set in
  // Administration > Application Settings > Marketing Settings. Empty
  // string when unset (id) / unresolved (username).
  marketingOwnerId: string;
  marketingOwnerUsername: string;
  // Who approves the Finance stage of a TMS BOM Request — set in
  // Application Settings > TMS Settings. Empty when unset (id) / unresolved
  // (username).
  bomFinanceApproverId: string;
  bomFinanceApproverUsername: string;
  /**
   * Staff who may create partner accounts, by user id.
   *
   * A per-USER list because module permissions here are per-ROLE, and the
   * sales people who do this share the generic 'user' role with a dozen
   * other accounts — granting it to the role would hand partner creation to
   * all of them. Admins and sales managers can always create partners
   * regardless; this list is purely additive. See canCreatePartner.
   */
  partnerCreatorIds: string[];
  // Day-of-month by which a Reimbursement sheet must be submitted — set in
  // Application Settings > Reimbursement Settings. null = no deadline
  // enforced. A specific month's deadline can be extended past this without
  // changing the global default — see lib/reimbursementDeadlineStore.ts.
  reimbursementDeadlineDay: number | null;
  updated_at: string;
  updated_by: string;
}

// Fields shared with the browser (quotation PDF generation) — excludes bank
// details, which have no reason to leave the server.
export type PublicAppConfig = Omit<AppConfig, 'bankAccountName' | 'bankAccountNumber' | 'bankIfsc' | 'bankName' | 'bankBranch' | 'notificationTemplates' | 'marketingOwnerId' | 'marketingOwnerUsername' | 'bomFinanceApproverId' | 'bomFinanceApproverUsername' | 'updated_at' | 'updated_by'>;

export type ProductStatus = 'active' | 'inactive';
export type ProductType = 'standard' | 'custom' | 'project_based';

export interface ProductRecord {
  id: string;
  created_at: string;
  created_by: string;
  created_by_id: string;
  // The reassignable Product Manager (Product.managerId) — falls back to
  // the creator when no explicit assignment has been made, see
  // lib/productStore.ts's toRecord.
  manager_id: string;
  manager_name: string;
  updated_at: string;
  name: string;
  sku: string;
  category: string;
  brand: string;
  description: string;
  unit: string;
  defaultQty: number;
  basePrice: number;
  sellingPrice: number;
  taxPercent: number;
  hsnSac: string;
  discountPercent: number;
  imageUrl: string;
  status: ProductStatus;
  type: ProductType;
  /**
   * The department this product BELONGS to (Product.departmentId), which is
   * not the same thing as the department of whoever manages it — a product
   * can be owned by someone outside the department that sells it. Empty when
   * it has not been categorised yet.
   */
  department_id: string;
  department_name: string;
}

/**
 * A product shown to a DEPARTMENT MANAGER as oversight, not ownership:
 * managed by one of their department's people, never by them.
 *
 * A separate type from ProductRecord on purpose. The two travel together
 * through the Product Manager screen, and the whole point of the feature is
 * that they must never be confused — a department head is accountable for
 * these, has not quoted them, and does not get them counted in their own
 * Pending/Won/Lost. The extra fields make the distinction impossible to lose
 * by accident: anything holding a TeamProductRecord knows whose it is.
 *
 * Built by lib/productManagerStore.ts's listTeamProducts.
 *
 * Note the two different departments in play, which used to be conflated:
 * `department_name` (inherited from ProductRecord) is the product's own, and
 * is what the card shows; `oversight_department_name` is the seat the viewer
 * holds that makes the product visible to them at all. They differ whenever
 * someone manages a product outside their own department, which is exactly
 * the case that made AV products appear under AI.
 */
export interface TeamProductRecord extends ProductRecord {
  /** The department whose manager seat grants the viewer sight of it. */
  oversight_department_id: string;
  oversight_department_name: string;
}

// One pending/action/plan/feedback note on a Product Manager's own timeline
// — see lib/productManagerStore.ts. Scoped to the PM (every product they
// created), not to one individual product.
export type ProductManagerNoteType = 'feedback' | 'action' | 'plan';

export interface ProductManagerNoteRecord {
  id: string;
  product_manager_id: string;
  type: ProductManagerNoteType;
  text: string;
  created_at: string;
  created_by: string;
}

export interface ProductManagerRollup {
  pm_id: string;
  pm_username: string;
  pm_name: string;
  product_count: number;
  pending_value: number;
  won_value: number;
  lost_value: number;
}

// A Product Manager's own Google-Forms-style survey asking the internal
// team for feedback on their product — distinct from ProductManagerNoteType
// 'feedback', which is the PM's own log entry summarizing what they heard.
export type ProductFeedbackQuestionType = 'text' | 'rating' | 'choice';

export interface ProductFeedbackQuestion {
  id: string;
  label: string;
  type: ProductFeedbackQuestionType;
  /** Only meaningful when type === 'choice'. */
  options?: string[];
}

export type ProductFeedbackAnswer = string | number;

export interface ProductFeedbackFormRecord {
  id: string;
  product_manager_id: string;
  pm_name: string;
  title: string;
  description: string;
  questions: ProductFeedbackQuestion[];
  status: 'open' | 'closed';
  response_count: number;
  created_at: string;
}

export interface ProductFeedbackResponseRecord {
  id: string;
  form_id: string;
  respondent_id: string | null;
  respondent_name: string;
  answers: Record<string, ProductFeedbackAnswer>;
  submitted_at: string;
}

// Drives the Dashboard tiles / sidebar for both built-in routes and enabled
// custom modules — Admin manages this from Module Manager instead of it
// being hardcoded per component. `key` for a built-in module matches the
// hardcoded id it used to have (e.g. 'projects', 'quotation'); custom module
// keys are `custom:<CustomModuleDef.key>`.
export interface ModuleConfigRecord {
  id: string;
  key: string;
  label: string;
  desc: string;
  icon: string;
  href: string;
  section: string;
  order: number;
  enabled: boolean;
  isCustom: boolean;
  visibleToRoles: UserRole[];
  // Optional department gate layered on top of visibleToRoles — absent/empty
  // means unrestricted (every module except the 7 TMS tiles). See
  // lib/moduleConfigStore.ts's departmentAllowsModule().
  visibleToDepartments?: string[];
}

export type CustomFieldType =
  | 'text'
  | 'number'
  | 'currency'
  | 'date'
  | 'time'
  | 'dropdown'
  | 'multiselect'
  | 'checkbox'
  | 'radio'
  | 'textarea'
  | 'richtext'
  | 'email'
  | 'phone'
  | 'file'
  | 'image'
  | 'user'
  | 'project'
  | 'product';

export interface CustomFieldDef {
  id: string;
  label: string;
  type: CustomFieldType;
  required: boolean;
  options: string[]; // dropdown / multiselect / radio choices
  order: number;
}

// A module defined entirely from the UI (Custom Module Builder) — one
// generic engine (app/modules/[key]) renders list/detail/create/edit for
// every CustomModuleDef instead of generating per-module code/routes/tables,
// since Next.js file-based routing can't create new routes at runtime.
export interface CustomModuleDef {
  id: string;
  key: string;
  name: string;
  icon: string;
  section: string;
  created_at: string;
  created_by: string;
  fields: CustomFieldDef[];
  requiresApproval: boolean;
  approverRole: UserRole | '';
  enabled: boolean;
}

export type CustomRecordStatus = 'active' | 'pending_approval' | 'approved' | 'rejected';

export interface CustomModuleRecord {
  id: string;
  created_at: string;
  created_by: string;
  updated_at: string;
  status: CustomRecordStatus;
  values: Record<string, unknown>;
  attachments: string[];
}

// ---------------------------------------------------------------------------
// Lead Capture (section 20) — converted from the standalone "Nanta Leads"
// event/trade-show lead-capture HTML tool into a native module. Same
// created_by-owned pattern as every other record store.
// ---------------------------------------------------------------------------

export type LeadPriority = 'hot' | 'warm' | 'cool' | '';

// How this lead first entered MatrixIQ — the capture method, set
// automatically. 'meta_lead_ads' leads flow through lib/metaLeadIngest.ts —
// see that file for the acquisition pipeline. Where the lead CAME FROM (the
// event or channel a rep picks, and the one sales reports on) is a separate
// field: LeadRecord.lead_source, see lib/leadSources.ts.
export type LeadSource = 'manual' | 'business_card' | 'csv_import' | 'meta_lead_ads';

// One entry from Meta's field_data array on a leadgen node — preserved
// verbatim (including custom/unmapped form questions) so nothing Meta sent
// is ever discarded, even if it doesn't map onto a MatrixIQ column.
export interface MetaLeadFieldDatum {
  name: string;
  values: string[];
}

export interface LeadRecord {
  /** Current AI analysis, when the lead has one (Leads list only). */
  ai_band?: string;
  ai_score?: number;
  ai_next_action?: string;
  id: string;
  created_at: string;
  created_by: string;
  updated_at: string;
  name: string;
  mobile: string;
  // Optional second number — some business cards list two (e.g. a direct
  // line and a mobile, or two people's numbers on a shared card).
  alt_mobile: string;
  email: string;
  designation: string;
  company: string;
  city: string;
  // Full postal address, separate from city — see
  // lib/leadReferenceOptions.ts and the 20261024100000 migration. Optional,
  // '' for every lead where nobody filled it in.
  company_address: string;
  // Who personally referred this lead, when it was one of
  // lib/leadReferenceOptions.ts's fixed names. '' for everything else.
  reference: string;
  card_image_url: string;
  interests: DomainKey[];
  sub_interests: string[];
  priority: LeadPriority;
  follow_up_actions: string[];
  budget: string;
  notes: string;
  // Set once "Convert to Project" runs (section 23 — CRM was merged into
  // Projects, so this is now the single "already converted" marker;
  // previously there was a separate crm_id for a since-retired CRM module).
  project_id: string;
  source: LeadSource;
  // The campaign/event/channel this lead came from — mandatory when a rep
  // captures one, '' for everything captured before the field existed.
  // See lib/leadSources.ts for the option list and why it is not `source`.
  lead_source: LeadOrigin;
  // Meta (Facebook/Instagram) Lead Ads attribution — blank for every source
  // other than 'meta_lead_ads'. See lib/metaLeadIngest.ts.
  meta_lead_id: string;
  meta_page_id: string;
  meta_form_id: string;
  meta_form_name: string;
  meta_campaign_id: string;
  meta_campaign_name: string;
  meta_adset_id: string;
  meta_adset_name: string;
  meta_ad_id: string;
  meta_ad_name: string;
  meta_platform: 'fb' | 'ig' | '';
  meta_created_at: string;
  meta_raw_field_data: MetaLeadFieldDatum[];
  // Public "Request a demo" form answers — blank for every other source.
  // Stored as their own columns (not folded into `notes`, where they used to
  // land as prose) so assignment rules and lead scoring can actually read
  // them. web_interests holds MatrixIQ MODULE names from
  // lib/landingContent.ts's INTEREST_OPTIONS — a different vocabulary from
  // `interests` above, which is DomainKey. See lib/demoRequestIntake.ts.
  web_industry: string;
  web_team_size: string;
  web_interests: string[];
  // ── Assignment ──────────────────────────────────────────────────────────
  // Who owns working this lead, set by a sales manager. Distinct from
  // created_by (who captured it) — a lead captured at a trade show by one rep
  // is routinely assigned to another, and both facts matter. All four are ''
  // for a lead that hasn't been assigned yet.
  // assigned_to_id is the stored FK; assigned_to / assigned_to_name /
  // assigned_by are resolved from the `assignee`/`assigner` associations on
  // read (same pattern as created_by) and are not writable.
  assigned_to_id: string;
  assigned_by_id: string;
  assigned_at: string;
  assigned_to: string;
  assigned_to_name: string;
  assigned_by: string;
  // ── Qualification call ──────────────────────────────────────────────────
  // The step between "assigned" and "worth a project": the assignee rings the
  // contact and records what came of it. Only 'suitable' creates a project —
  // see lib/leadCall.ts. '' means nobody has called yet.
  // called_by is resolved from the `caller` association on read.
  call_outcome: LeadCallOutcome;
  called_at: string;
  called_by_id: string;
  called_by_name: string;
  call_remark: string;
  /** Only for 'callback' — the day the rep promised to ring back. */
  callback_at: string;
}

// '' = not called yet. 'suitable' converts the lead into a Sales project;
// 'not_suitable' keeps it as a contact only (still in Client Master, never in
// the pipeline); 'completed' also keeps it a contact only, for a call that
// resolved the matter without being a rejection (e.g. handled outside the
// project pipeline) — same no-project rule as 'not_suitable', just without
// implying the lead was a bad fit; 'callback' leaves it in the queue with a date.
export type LeadCallOutcome = '' | 'suitable' | 'not_suitable' | 'completed' | 'callback';

export const LEAD_CALL_OUTCOMES: LeadCallOutcome[] = ['suitable', 'not_suitable', 'completed', 'callback'];

/**
 * Outcomes that mean the rep has DEALT with the lead, so it stops being
 * chased as unattended (see isLeadUnattended in lib/followUp.ts).
 *
 * 'callback' is deliberately absent: it is the one outcome that leaves the
 * lead in the queue, and it carries its own deadline in callback_at.
 *
 * Named rather than written inline because it was inline, and 'completed'
 * was added to LeadCallOutcome later without that list being updated — so
 * 456 leads a rep had explicitly closed kept ageing into the Unattended
 * count with nothing to do about them. A fifth outcome added here must be
 * classified here too.
 */
export const LEAD_CLOSED_OUTCOMES: LeadCallOutcome[] = ['suitable', 'not_suitable', 'completed'];

// A colleague the capturer can hand a scanned card over to on the wizard's
// Confirm Details step — see lib/leadHandover.ts.
export interface LeadHandoverRecipient {
  id: string;
  name: string;
  department: string;
  designation: string;
  /** True for the one entry that is the capturer themselves ("keep it"). */
  self?: boolean;
}

// What happened to a requested hand-over, returned with the saved lead:
// handed_over — now assigned to them, and they were emailed;
// kept_by_capturer — the capturer assigned it to themselves (no email, no
//   notification: they are standing right there and just did it);
// already_with_them — a re-scanned lead they already had (no second email);
// kept_existing — a re-scanned lead already routed to someone else, left there;
// failed — the lead was saved but stayed unassigned.
export interface LeadHandoverOutcome {
  status: 'handed_over' | 'kept_by_capturer' | 'already_with_them' | 'kept_existing' | 'failed';
  toName: string;
}

// ---------------------------------------------------------------------------
// Meta (Facebook/Instagram) Lead Ads integration — lib/metaConfig.ts,
// lib/metaGraphClient.ts, lib/metaLeadIngest.ts, app/api/integrations/meta/*,
// app/api/admin/meta-integration/*. Credentials (App ID/Secret, verify
// token, Page access token) are never stored here or anywhere in the
// database — they live only in server env vars (META_APP_ID etc.). This
// record is purely non-secret operational/routing state.
// ---------------------------------------------------------------------------

export type MetaAssignmentMode = 'fixed' | 'round_robin' | 'campaign';

export interface MetaCampaignRoute {
  departmentId?: string;
  ownerId?: string;
}

export interface MetaIntegrationConfigRecord {
  id: string;
  webhookVerified: boolean;
  lastConnectionTestAt: string;
  lastConnectionTestOk: boolean | null;
  lastConnectionTestMessage: string;
  lastWebhookReceivedAt: string;
  lastSuccessfulSyncAt: string;
  assignmentMode: MetaAssignmentMode;
  defaultDepartmentId: string;
  defaultOwnerId: string;
  defaultOwnerUsername: string;
  roundRobinPool: string[]; // user ids
  roundRobinCursor: number;
  campaignRoutingMap: Record<string, MetaCampaignRoute>;
  updatedAt: string;
  updatedByUsername: string;
}

export type MetaWebhookEventStatus = 'pending' | 'processed' | 'failed' | 'ignored_duplicate';

export interface MetaWebhookEventRecord {
  id: string;
  leadgenId: string;
  pageId: string;
  formId: string;
  rawPayload: unknown;
  status: MetaWebhookEventStatus;
  attempts: number;
  lastError: string;
  resultingLeadId: string;
  createdAt: string;
  processedAt: string;
}

// ---------------------------------------------------------------------------
// Department Master & dynamic Role Management (section 21) — replaces the
// free-text Department field and the fixed UserRole union with UI-managed
// masters. See lib/departmentStore.ts / lib/roleStore.ts / lib/permissions.ts.
// ---------------------------------------------------------------------------

export type DepartmentStatus = 'active' | 'inactive';

export interface DepartmentRecord {
  id: string;
  name: string;
  description: string;
  order: number;
  status: DepartmentStatus;
  created_at: string;
  created_by: string;
  updated_at: string;
  updated_by: string;
  // Who manages this department — supports more than one (e.g. Sales has
  // two). Drives demo-schedule domain-manager routing/notifications and
  // Dashboard "awaiting your approval" visibility; not a login-role concept.
  managerIds: string[];
  managerNames: string[];
}

// One row of a role's permission matrix, keyed by module (ModuleConfigRecord.key,
// e.g. 'crm', 'product-master', 'custom:site-inspection').
// 'manage' is the TMS Tab Access "full administrative control of this
// module" bit — also doubles as the exact mechanism for Engineer/Technician
// seeing only their own tasks (see lib/tmsAccess.ts's canManageAllTmsTasks).
export type ModulePermissionAction = 'view' | 'create' | 'edit' | 'delete' | 'export' | 'print' | 'approve' | 'reject' | 'assign' | 'manage';
export type ModulePermissionSet = Partial<Record<ModulePermissionAction, boolean>>;

export type GlobalCapability = 'manageSettings' | 'manageUsers' | 'manageRoles' | 'manageDepartments' | 'viewAllDepartments';

export interface RolePermissions {
  modules: Record<string, ModulePermissionSet>;
  manageSettings: boolean;
  manageUsers: boolean;
  manageRoles: boolean;
  manageDepartments: boolean;
  // Decoupled from `isPrivileged` (which still gates admin-panel access,
  // pricing-edit rights, and deletes): this is the ONLY thing that decides
  // org-wide vs department-scoped DATA VISIBILITY across Projects,
  // Quotations, Site Visits, Leads, Delivery Challans, and Marketing
  // Requests (see lib/departmentScope.ts). A role without this sees only
  // its own records, plus its managed department(s)' records if any
  // (Department.managerIds) — never every department's data by default.
  viewAllDepartments: boolean;
}

export type RoleStatus = 'active' | 'inactive';

export interface RoleRecord {
  id: string;
  key: string; // stable slug — this is what UserRecord.role stores
  label: string;
  description: string;
  isSystem: boolean; // one of the 6 built-in roles — key can't change, can't be deleted
  isPrivileged: boolean; // reaches /admin/* and sees org-wide data, not just own records
  status: RoleStatus;
  order: number;
  permissions: RolePermissions;
  created_at: string;
  created_by: string;
  updated_at: string;
  updated_by: string;
}

// ---------------------------------------------------------------------------
// TMS (Technical Management System) — a self-contained module for the
// Robotics/AI/AV/R&D departments (see lib/tmsAccess.ts for the
// department + role gate, lib/tmsProjectStore.ts etc. for the stores). A
// TmsProjectRecord is a TECHNICAL EXECUTION project (team, budget, status
// Planning/Not Started/In Progress/On Hold/Completed/Cancelled) — a
// deliberately separate concept from ProjectRecord above (the sales
// pipeline), not a variant of it. No time-tracking/hours/billable field
// exists anywhere in this module by explicit product requirement — do not
// add one.
// ---------------------------------------------------------------------------

export type TmsProjectStatus = 'planning' | 'not_started' | 'in_progress' | 'on_hold' | 'completed' | 'cancelled';
export type TmsPriority = 'low' | 'medium' | 'high';
export type TmsProjectType = 'department' | 'combined';

// Phase-wise delivery — see lib/tmsProjectPhaseStore.ts. A phase's
// expected_end_date is ITS OWN deadline; TmsProjectRecord.deadline remains
// the whole project's and is unaffected by phases.
export type TmsProjectPhaseStatus = 'pending' | 'in_progress' | 'completed';

export interface TmsProjectPhaseRecord {
  id: string;
  tms_project_id: string;
  name: string;
  description: string;
  expected_end_date: string;
  /** Delivery order, not creation order — phases get reordered. */
  sequence: number;
  status: TmsProjectPhaseStatus;
  /** Stamped when status becomes 'completed', cleared on reopen. */
  completed_at: string;
  created_by_name: string;
  created_at: string;
}

export interface TmsProjectRecord {
  id: string;
  project_code: string;
  created_at: string;
  created_by: string;
  name: string;
  client_name: string;
  client_contact: string;
  description: string;
  // "Primary/owning" department — unchanged meaning, still the single value
  // every pre-existing single-department caller keys off. For the full set
  // of departments a project touches (1 for 'department', 2+ for
  // 'combined'), use department_ids/department_names below.
  department_id: string;
  department_name: string;
  project_type: TmsProjectType;
  // Free text — 'R&D' / 'Development' / 'Client' from the fixed options, or
  // whatever was typed when 'Other' was picked (the typed text replaces the
  // literal word 'Other' in storage, same pattern as the Office Operation
  // Expense register's own 'Other' fields). '' for a project created before
  // this field existed.
  project_category: string;
  department_ids: string[];
  department_names: string[];
  project_manager_id: string;
  project_manager_name: string;
  team_member_ids: string[];
  team_member_names: string[];
  start_date: string;
  estimated_close_date: string;
  actual_close_date: string;
  deadline: string;
  budget: number;
  status: TmsProjectStatus;
  priority: TmsPriority;
  progress_percent: number;
  /**
   * completed/total tasks, or null when the project has no tasks. Served
   * by the LIST so its Progress column can show the same figure the
   * detail page headlines — they used to disagree: the list showed the
   * manual percentage while the detail page silently switched to this
   * one the moment a project had any task (REL-WORKFLOW-001).
   */
  task_derived_progress?: number | null;
  remarks: string;
  attachments: string[];
  /** Completion & Handover record (lib/tmsProjectCompletion.ts) — null until closed. */
  completion_details?: import('./tmsProjectCompletion').TmsCompletionDetails | null;
  updated_at: string;
  // Set once, at handoff, by lib/tmsHandoff.ts — '' for a project created
  // natively in TMS rather than from a won Sales deal.
  sales_project_id: string;
  sales_person_name: string;
  sales_person_username: string;
}

export type DeadlineExtensionReason = 'user_end' | 'client_end';
export type DeadlineExtensionStatus = 'pending_manager' | 'pending_admin' | 'approved' | 'rejected';

export interface TmsDeadlineExtensionRecord {
  id: string;
  tmsProjectId: string;
  previousDeadline: string;
  newDeadline: string;
  reason: DeadlineExtensionReason;
  remark: string;
  attachments: string[];
  status: DeadlineExtensionStatus;
  extendedByName: string;
  extendedByUsername: string;
  approvedByName: string;
  approvedByUsername: string;
  approvedAt: string;
  decisionRemark: string;
  createdAt: string;
}

// TMS Task's equivalent (extends tms_tasks.due_date). Same shape as the TMS
// project record above, keyed on taskId — a task's due date is scored by
// lib/departmentScoring.ts exactly as a project's deadline is, so it carries
// the same approval chain rather than being a plain field edit.
export interface TmsTaskDeadlineExtensionRecord {
  id: string;
  taskId: string;
  previousDeadline: string;
  newDeadline: string;
  reason: DeadlineExtensionReason;
  remark: string;
  attachments: string[];
  status: DeadlineExtensionStatus;
  extendedByName: string;
  extendedByUsername: string;
  approvedByName: string;
  approvedByUsername: string;
  approvedAt: string;
  decisionRemark: string;
  createdAt: string;
}

// Sales Project's equivalent of the above (extends expected_closing_date) —
// same shape, no attachments field (never asked for on this side).
export interface ProjectDeadlineExtensionRecord {
  id: string;
  projectId: string;
  previousDeadline: string;
  newDeadline: string;
  reason: DeadlineExtensionReason;
  remark: string;
  status: DeadlineExtensionStatus;
  requestedByName: string;
  requestedByUsername: string;
  approvedByName: string;
  approvedByUsername: string;
  approvedAt: string;
  decisionRemark: string;
  createdAt: string;
}

// blocked/ready_for_review are the two engineer-workflow additions — see
// lib/tmsTaskStore.ts's VALID_TRANSITIONS for who may move between which.
export type TmsTaskStatus = 'to_do' | 'in_progress' | 'on_hold' | 'completed' | 'cancelled' | 'blocked' | 'ready_for_review';

export interface TmsTaskRecord {
  id: string;
  created_at: string;
  created_by: string;
  project_id: string;
  project_name: string;
  name: string;
  assignee_id: string;
  assignee_name: string;
  department_id: string;
  department_name: string;
  description: string;
  priority: TmsPriority;
  status: TmsTaskStatus;
  progress_percent: number;
  start_date: string;
  due_date: string;
  completion_date: string;
  remarks: string;
  attachments: string[];
  updated_at: string;
}

export interface TmsTaskUpdateRecord {
  id: string;
  taskId: string;
  progressPercent: number;
  statusAtUpdate: TmsTaskStatus;
  remark: string;
  attachments: string[];
  updatedByName: string;
  updatedByUsername: string;
  createdAt: string;
}

// Full chain: draft -> submitted -> approved (Technical Manager) ->
// finance_approved (the configured Finance Approver) -> payment_done
// (Accounts, with a payment-proof attachment) -> received (the original
// requester confirms material in hand). rejected is reachable from
// 'submitted'/'under_review' (Technical Manager) or 'approved' (Finance
// Approver) — terminal either way. sent_for_procurement/completed remain
// the separate, pre-existing Procurement-handoff path off 'approved',
// unrelated to (and not required before) the finance/payment chain.
export type TmsBomRequestStatus =
  | 'draft'
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'admin_approved'
  | 'finance_approved'
  | 'payment_done'
  | 'received'
  | 'rejected'
  | 'sent_for_procurement'
  | 'completed';

export interface TmsBomRequestRecord {
  id: string;
  bom_request_code: string;
  created_at: string;
  created_by: string;
  project_id: string;
  project_name: string;
  requested_by_id: string;
  requested_by_name: string;
  department_id: string;
  department_name: string;
  request_date: string;
  required_date: string;
  item_name: string;
  item_description: string;
  part_number: string;
  quantity: number;
  specification: string;
  preferred_brand: string;
  estimated_cost: number;
  remarks: string;
  attachments: string[];
  status: TmsBomRequestStatus;
  rejection_reason: string;
  reviewed_by_id: string;
  reviewed_by_name: string;
  reviewed_at: string;
  admin_reviewed_by_id: string;
  admin_reviewed_by_name: string;
  admin_reviewed_at: string;
  finance_reviewed_by_id: string;
  finance_reviewed_by_name: string;
  finance_reviewed_at: string;
  payment_marked_by_id: string;
  payment_marked_by_name: string;
  payment_marked_at: string;
  payment_proof_attachments: string[];
  received_by_id: string;
  received_by_name: string;
  received_at: string;
  updated_at: string;
  // Viewer-specific, not persisted — computed fresh per request by the
  // GET /api/tms/bom-requests/[id] route so the detail page can gate its
  // Approve/Reject/Approve (Finance) actions to who the server would
  // actually accept them from, instead of showing them to every viewer.
  viewer_can_approve?: boolean;
  viewer_can_reject?: boolean;
  viewer_can_admin_approve?: boolean;
  viewer_can_finance_approve?: boolean;
  /**
   * Whether a Finance Approver is configured, i.e. whether the optional
   * Finance step is part of this org's chain at all. Drives the approval
   * trail — see lib/tmsBomApprovalChain.ts.
   */
  finance_stage_enabled?: boolean;
}

export type TmsPurchaseStatus = 'requested' | 'quotation_required' | 'quotation_received' | 'approval_pending' | 'approved' | 'po_created' | 'ordered' | 'cancelled';
export type TmsDeliveryStatus = 'pending' | 'partially_received' | 'received' | 'cancelled';

export interface TmsProcurementRecord {
  id: string;
  procurement_code: string;
  created_at: string;
  created_by: string;
  project_id: string;
  project_name: string;
  bom_request_id: string;
  bom_request_code: string;
  item_name: string;
  part_number: string;
  quantity: number;
  vendor: string;
  estimated_cost: number;
  quoted_cost: number;
  final_cost: number;
  request_date: string;
  required_date: string;
  expected_delivery_date: string;
  actual_delivery_date: string;
  purchase_status: TmsPurchaseStatus;
  delivery_status: TmsDeliveryStatus;
  remarks: string;
  documents: string[];
  /** Vendor payment, recorded by Accounts. */
  payment_status: 'unpaid' | 'paid';
  paid_amount: number;
  payment_date: string;
  payment_method: string;
  payment_reference: string;
  payment_proofs: string[];
  payment_marked_by_name: string;
  updated_at: string;
}

// Office Operation Expense Management (HR section) — one line item of the
// HR/Admin department's own operating spend. `sr_no` is the DB-assigned
// human-facing serial (see the migration), separate from the UUID `id`.
export interface OfficeOperationExpenseRecord {
  id: string;
  sr_no: number;
  created_at: string;
  updated_at: string;
  created_by: string;
  creator_name: string;
  date: string;
  usecase: string;
  // Sub-level of `usecase` — the specific salary under 'Salary', or the
  // free-typed label under 'Other'. Empty for usecases with no second level.
  usecase_detail: string;
  // The head of expense — a value from OFFICE_EXPENSE_ITEMS. Labelled
  // "Expense Head" in the UI and the Excel voucher.
  item_name: string;
  // Sub-level of `item_name` — the departments for 'Department', or the chosen
  // sub-items. Several may be selected on one entry. See
  // lib/officeOperationExpenseOptions.ts.
  item_sub_names: string[];
  // Optional — null when no quantity was entered (e.g. an electricity bill),
  // which is deliberately distinct from a quantity of 1.
  item_qty: number | null;
  amount: number;
  description: string;
  remarks: string;
  // Ahmedabad / Mumbai (lib/officeOperationExpenseOptions.ts). '' on an entry
  // that predates this field.
  office_location: string;
  // Saved as a draft (payment_status 'draft', see lib/entryDraft.ts): not in
  // the Accounts queue, the totals or the exports until it is submitted.
  is_draft?: boolean;
}

// ---------------------------------------------------------------------------
// General Task engine — the shared, department-agnostic task/assignment/
// submission/review workflow used by BOTH the Admin "assign to Department ->
// Employee" flow and the HR operational module (lib/generalTaskStore.ts).
// Deliberately separate from TmsTaskRecord, which stays bound to TmsProject
// and the 4 TMS-only departments.
// ---------------------------------------------------------------------------

export type GeneralTaskSourceModule = 'admin' | 'hr' | 'team';
export type GeneralTaskPriority = 'low' | 'medium' | 'high' | 'critical';
// pending -> in_progress -> under_review -> approved (review path), or
// pending -> in_progress -> completed (requires_review=false path).
// under_review -> rework_required -> in_progress -> under_review (loop) is
// also valid. rejected/cancelled/approved/completed are terminal.
// 'declined' is the ASSIGNEE refusing the task; 'rejected' is the REVIEWER
// refusing the submitted work. Different actor, different follow-up — see
// db/migrations/20261005090000-general-task-decline.js.
export type GeneralTaskStatus = 'pending' | 'in_progress' | 'under_review' | 'rework_required' | 'approved' | 'rejected' | 'declined' | 'cancelled' | 'completed';

export interface GeneralTaskRecord {
  id: string;
  source_module: GeneralTaskSourceModule;
  created_at: string;
  created_by: string; // username
  title: string;
  description: string;
  department_id: string;
  department_name: string;
  assignee_id: string;
  assignee_name: string;
  assignee_username: string;
  reviewer_id: string;
  reviewer_name: string;
  reviewer_username: string;
  priority: GeneralTaskPriority;
  status: GeneralTaskStatus;
  requires_review: boolean;
  category: string;
  project_id: string;
  project_name: string;
  tms_project_id: string;
  tms_project_name: string;
  start_date: string;
  deadline: string;
  remarks: string;
  attachments: string[];
  labels: string[];
  updated_at: string;
}

export interface GeneralTaskUpdateRecord {
  id: string;
  taskId: string;
  statusAtUpdate: GeneralTaskStatus;
  workSummary: string;
  remarks: string;
  attachments: string[];
  updatedByName: string;
  updatedByUsername: string;
  createdAt: string;
}

export interface GeneralTaskDeadlineChangeRecord {
  id: string;
  taskId: string;
  previousDeadline: string;
  newDeadline: string;
  remark: string;
  changedByName: string;
  changedByUsername: string;
  createdAt: string;
}

export type AttendanceStatus = 'present' | 'absent' | 'half_day' | 'on_leave' | 'holiday' | 'wfh';

export interface AttendanceRecordEntry {
  id: string;
  user_id: string;
  user_name: string;
  date: string;
  status: AttendanceStatus;
  marked_by_name: string;
  remarks: string;
}

export type LeaveType = 'casual' | 'sick' | 'earned' | 'unpaid' | 'other';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface LeaveRequestRecord {
  id: string;
  user_id: string;
  user_name: string;
  leave_type: LeaveType;
  start_date: string;
  end_date: string;
  days: number;
  reason: string;
  status: LeaveStatus;
  approved_by_name: string;
  approved_at: string;
  remarks: string;
  created_at: string;
}
