// Customization requests (docs/enterprise-saas-audit.md §5.2) — pure, safe
// in client and server code.
//
// A customization is NANTA-built functionality for one client: requested,
// estimated, proposed with a ONE-TIME fee, approved by the client, built,
// tested, accepted by the client, deployed. Recurring fees are 0 unless
// explicitly agreed in the proposal. The resulting code is a reviewed
// release behind a Module Master module (tier 'custom', organization-
// specific by default); nothing the client uploads is ever executed.

export const CUSTOMIZATION_STATUSES = [
  'REQUESTED',
  'UNDER_REVIEW',
  'ESTIMATION',
  'PROPOSAL_SENT',
  'APPROVED',
  'IN_DEVELOPMENT',
  'TESTING',
  'CLIENT_APPROVAL',
  'DEPLOYED',
  'COMPLETED',
  'REJECTED',
  'CANCELLED'
] as const;
export type CustomizationStatus = (typeof CUSTOMIZATION_STATUSES)[number];

export const CUSTOMIZATION_STATUS_LABEL: Record<CustomizationStatus, string> = {
  REQUESTED: 'Requested',
  UNDER_REVIEW: 'Under review',
  ESTIMATION: 'Estimation',
  PROPOSAL_SENT: 'Proposal sent',
  APPROVED: 'Approved',
  IN_DEVELOPMENT: 'In development',
  TESTING: 'Testing',
  CLIENT_APPROVAL: 'Client approval',
  DEPLOYED: 'Deployed',
  COMPLETED: 'Completed',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled'
};

/** The main line, for progress bars. */
export const CUSTOMIZATION_FLOW: CustomizationStatus[] = CUSTOMIZATION_STATUSES.slice(0, 10) as CustomizationStatus[];

export const FINAL_STATUSES: readonly CustomizationStatus[] = ['COMPLETED', 'CANCELLED'];

/** Where the Platform may move a request from each status. */
const PLATFORM_TRANSITIONS: Record<CustomizationStatus, CustomizationStatus[]> = {
  REQUESTED: ['UNDER_REVIEW', 'REJECTED', 'CANCELLED'],
  UNDER_REVIEW: ['ESTIMATION', 'REJECTED', 'CANCELLED'],
  ESTIMATION: ['PROPOSAL_SENT', 'UNDER_REVIEW', 'CANCELLED'],
  // Approved / rejected here on the client's behalf (they agreed by email or
  // on a call) — a note saying so is required. Back to ESTIMATION to revise.
  PROPOSAL_SENT: ['APPROVED', 'REJECTED', 'ESTIMATION', 'CANCELLED'],
  APPROVED: ['IN_DEVELOPMENT', 'CANCELLED'],
  IN_DEVELOPMENT: ['TESTING', 'CANCELLED'],
  TESTING: ['CLIENT_APPROVAL', 'IN_DEVELOPMENT'],
  CLIENT_APPROVAL: ['DEPLOYED', 'IN_DEVELOPMENT'],
  DEPLOYED: ['COMPLETED'],
  COMPLETED: [],
  // Reopened for another look.
  REJECTED: ['UNDER_REVIEW'],
  CANCELLED: []
};

/** What the client (an organization admin) may decide, and where it leads. */
export const CLIENT_DECISIONS = {
  PROPOSAL_SENT: { approve: 'APPROVED', reject: 'REJECTED' },
  CLIENT_APPROVAL: { approve: 'DEPLOYED', reject: 'IN_DEVELOPMENT' }
} as const satisfies Partial<Record<CustomizationStatus, { approve: CustomizationStatus; reject: CustomizationStatus }>>;
export type ClientDecision = 'approve' | 'reject';

export function platformNextStatuses(from: CustomizationStatus): CustomizationStatus[] {
  return PLATFORM_TRANSITIONS[from] ?? [];
}

/**
 * Moves that stand for the CLIENT's decision. When the Platform makes one
 * (approval given outside the app), it must say so in a note.
 */
export function platformMoveNeedsNote(from: CustomizationStatus, to: CustomizationStatus): boolean {
  if (to === 'REJECTED' || to === 'CANCELLED') return true;
  return (from === 'PROPOSAL_SENT' && to === 'APPROVED') || (from === 'CLIENT_APPROVAL' && to === 'DEPLOYED');
}

/** Pricing (fees, discount, GST, milestones) may change only before the proposal goes out. */
export function pricingEditable(status: CustomizationStatus): boolean {
  return status === 'REQUESTED' || status === 'UNDER_REVIEW' || status === 'ESTIMATION';
}

/** Details (title, scope, spec, ETA, team) may change until the request is closed. */
export function detailsEditable(status: CustomizationStatus): boolean {
  return !FINAL_STATUSES.includes(status) && status !== 'REJECTED';
}

/** The client sees the price once the proposal has gone out. */
export function clientSeesPricing(status: CustomizationStatus): boolean {
  return !pricingEditable(status);
}

/** Invoices may be raised once the client has approved the proposal. */
export function invoicingAllowed(status: CustomizationStatus): boolean {
  return ['APPROVED', 'IN_DEVELOPMENT', 'TESTING', 'CLIENT_APPROVAL', 'DEPLOYED', 'COMPLETED'].includes(status);
}

/** The module may be granted to the client for acceptance testing onwards. */
export function publishingAllowed(status: CustomizationStatus): boolean {
  return ['TESTING', 'CLIENT_APPROVAL', 'DEPLOYED', 'COMPLETED'].includes(status);
}

const paise = (n: number) => Math.round(n * 100) / 100;

export interface CustomizationPricing {
  oneTimeFee: number | null;
  discount: number;
  gstRate: number;
  recurringFee: number;
  maintenanceFee: number;
}

/** One-time fee after discount, before GST. */
export function netOneTimeFee(p: Pick<CustomizationPricing, 'oneTimeFee' | 'discount'>): number {
  return paise(Math.max(0, (p.oneTimeFee ?? 0) - p.discount));
}

export interface MilestoneInput {
  title: string;
  amount: number;
  dueDate: string | null;
}

export class CustomizationInputError extends Error {}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function money(v: unknown, label: string, { allowEmpty = false } = {}): number | null {
  if (allowEmpty && (v === '' || v === null || v === undefined)) return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) throw new CustomizationInputError(`${label}: enter an amount of 0 or more.`);
  return paise(n);
}

/** The pricing form. Recurring and maintenance fees default to 0 — charged only if set. Pure. */
export function parsePricingInput(raw: Record<string, unknown>): CustomizationPricing {
  const oneTimeFee = money(raw.oneTimeFee, 'One-time fee', { allowEmpty: true });
  const discount = money(raw.discount ?? 0, 'Discount') ?? 0;
  const recurringFee = money(raw.recurringFee ?? 0, 'Recurring module fee') ?? 0;
  const maintenanceFee = money(raw.maintenanceFee ?? 0, 'Maintenance fee') ?? 0;
  const gstRate = raw.gstRate === undefined || raw.gstRate === '' ? 18 : Number(raw.gstRate);
  if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 28) throw new CustomizationInputError('GST rate: 0–28%.');
  if (discount > (oneTimeFee ?? 0)) throw new CustomizationInputError('Discount is more than the one-time fee.');
  return { oneTimeFee, discount, gstRate, recurringFee, maintenanceFee };
}

/** The milestone list (replaces the whole set). Pure. */
export function parseMilestones(raw: unknown): MilestoneInput[] {
  if (!Array.isArray(raw)) return [];
  if (raw.length > 20) throw new CustomizationInputError('At most 20 milestones.');
  return raw.map((value, i) => {
    const m = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
    const title = typeof m.title === 'string' ? m.title.trim().slice(0, 160) : '';
    if (!title) throw new CustomizationInputError(`Milestone ${i + 1}: give it a name.`);
    const amount = money(m.amount, `Milestone ${i + 1}`) ?? 0;
    if (amount <= 0) throw new CustomizationInputError(`Milestone ${i + 1}: amount must be more than 0.`);
    const dueDate = typeof m.dueDate === 'string' && m.dueDate ? m.dueDate : null;
    if (dueDate && !DATE_RE.test(dueDate)) throw new CustomizationInputError(`Milestone ${i + 1}: due date is not valid.`);
    return { title, amount, dueDate };
  });
}

/**
 * Why a proposal can't be sent yet, or null. The fee must be set, and staged
 * payments (if any) must add up to exactly the fee after discount. Pure.
 */
export function proposalProblem(p: CustomizationPricing, milestones: Pick<MilestoneInput, 'amount'>[]): string | null {
  if (p.oneTimeFee === null) return 'Set the one-time fee (0 if there is none) before sending the proposal.';
  if (milestones.length) {
    const sum = paise(milestones.reduce((n, m) => n + m.amount, 0));
    const net = netOneTimeFee(p);
    if (Math.abs(sum - net) > 0.005) return `Milestones add up to ₹${sum.toFixed(2)}; the fee after discount is ₹${net.toFixed(2)}.`;
  }
  return null;
}

/** What may be invoiced next. Pure. */
export function nextInvoiceable(
  status: CustomizationStatus,
  pricing: CustomizationPricing,
  milestones: { id: string; title: string; amount: number; invoiceId: string | null; invoiceLive: boolean }[],
  hasLiveFullInvoice: boolean
): { kind: 'full'; amount: number } | { kind: 'milestones'; ids: string[] } | { kind: 'none'; reason: string } {
  if (!invoicingAllowed(status)) return { kind: 'none', reason: 'Invoices can be raised once the client has approved the proposal.' };
  if (milestones.length) {
    const open = milestones.filter((m) => !m.invoiceId || !m.invoiceLive).map((m) => m.id);
    return open.length ? { kind: 'milestones', ids: open } : { kind: 'none', reason: 'Every milestone has been invoiced.' };
  }
  const amount = netOneTimeFee(pricing);
  if (amount <= 0) return { kind: 'none', reason: 'There is no one-time fee to invoice.' };
  if (hasLiveFullInvoice) return { kind: 'none', reason: 'The one-time fee has already been invoiced.' };
  return { kind: 'full', amount };
}

/* ------------------------------- request form ------------------------------- */

export const CUSTOMIZATION_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type CustomizationPriority = (typeof CUSTOMIZATION_PRIORITIES)[number];

export const CUSTOMIZATION_CATEGORIES = ['Module', 'Workflow', 'Report', 'Dashboard', 'Fields', 'Integration', 'Other'] as const;

export interface RequestDetailsInput {
  title: string;
  category: string;
  scope: string;
  spec: string;
  priority: CustomizationPriority;
}

/** Title, category, scope, spec, priority. Pure. */
export function parseRequestDetails(raw: Record<string, unknown>): RequestDetailsInput {
  const s = (k: string, max: number) => (typeof raw[k] === 'string' ? (raw[k] as string).trim().slice(0, max) : '');
  const title = s('title', 160);
  if (title.length < 3) throw new CustomizationInputError('Give the request a title.');
  const category = s('category', 60);
  const priority = (s('priority', 10) || 'normal') as CustomizationPriority;
  if (!CUSTOMIZATION_PRIORITIES.includes(priority)) throw new CustomizationInputError('Priority is not valid.');
  return { title, category, scope: s('scope', 20_000), spec: s('spec', 100_000), priority };
}

export interface PlanningInput {
  eta: string | null;
  estimateHours: number | null;
  estimatedCost: number | null;
  assignees: string[];
}

/** Internal planning fields (never shown to the client). Pure. */
export function parsePlanning(raw: Record<string, unknown>): PlanningInput {
  const eta = typeof raw.eta === 'string' && raw.eta ? raw.eta : null;
  if (eta && !DATE_RE.test(eta)) throw new CustomizationInputError('Delivery date is not valid.');
  const hours = raw.estimateHours === '' || raw.estimateHours == null ? null : Number(raw.estimateHours);
  if (hours !== null && (!Number.isFinite(hours) || hours < 0 || hours > 100_000)) throw new CustomizationInputError('Estimated hours: 0 or more.');
  const estimatedCost = money(raw.estimatedCost, 'Estimated cost', { allowEmpty: true });
  const list = Array.isArray(raw.assignees) ? raw.assignees : typeof raw.assignees === 'string' ? raw.assignees.split(/[\n,]/) : [];
  const assignees = [...new Set(list.map((a) => String(a).trim().slice(0, 120)).filter(Boolean))].slice(0, 10);
  return { eta, estimateHours: hours === null ? null : Math.round(hours * 10) / 10, estimatedCost, assignees };
}

/** Pure: "CR-2026-0007". */
export function formatRequestNumber(year: number, seq: number): string {
  return `CR-${year}-${String(seq).padStart(4, '0')}`;
}

/* ------------------------------- client view ------------------------------- */

export interface CustomizationRecord {
  id: string;
  number: string;
  organizationId: string;
  organizationName: string;
  title: string;
  category: string;
  scope: string;
  spec: string;
  priority: CustomizationPriority;
  status: CustomizationStatus;
  requestedVia: 'platform' | 'organization';
  requestedBy: string;
  estimateHours: number | null;
  estimatedCost: number | null;
  pricing: CustomizationPricing;
  eta: string | null;
  assignees: string[];
  moduleKey: string | null;
  proposalSentAt: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  deliveredAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomizationMilestone {
  id: string;
  title: string;
  amount: number;
  dueDate: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceStatus: string | null;
}

export type EventKind = 'status' | 'comment' | 'attachment' | 'proposal' | 'decision' | 'pricing' | 'invoice' | 'release';

export interface CustomizationEvent {
  id: string;
  kind: EventKind;
  visibility: 'internal' | 'client';
  body: string;
  fromStatus: CustomizationStatus | null;
  toStatus: CustomizationStatus | null;
  attachment: { name: string; size: number; contentType: string } | null;
  actorType: 'platform' | 'organization' | 'system';
  actor: string;
  createdAt: string;
}

export interface ClientCustomizationView {
  id: string;
  number: string;
  title: string;
  category: string;
  scope: string;
  spec: string;
  priority: CustomizationPriority;
  status: CustomizationStatus;
  requestedBy: string;
  eta: string | null;
  pricing: (CustomizationPricing & { net: number }) | null;
  milestones: { title: string; amount: number; dueDate: string | null; invoiced: boolean }[];
  decision: ClientDecision[] | null;
  createdAt: string;
  updatedAt: string;
  events: CustomizationEvent[];
}

/**
 * What an organization admin sees of their own request: no internal cost,
 * hours, team or internal notes; no price until the proposal has gone out.
 * Platform actors are shown as "NANTA TECH", never by email. Pure.
 */
export function clientView(r: CustomizationRecord, milestones: CustomizationMilestone[], events: CustomizationEvent[]): ClientCustomizationView {
  const showPrice = clientSeesPricing(r.status);
  const decision = r.status in CLIENT_DECISIONS ? (['approve', 'reject'] as ClientDecision[]) : null;
  return {
    id: r.id,
    number: r.number,
    title: r.title,
    category: r.category,
    scope: r.scope,
    spec: r.spec,
    priority: r.priority,
    status: r.status,
    requestedBy: r.requestedVia === 'organization' ? r.requestedBy : 'NANTA TECH',
    eta: r.eta,
    pricing: showPrice ? { ...r.pricing, net: netOneTimeFee(r.pricing) } : null,
    milestones: showPrice ? milestones.map((m) => ({ title: m.title, amount: m.amount, dueDate: m.dueDate, invoiced: !!m.invoiceId && m.invoiceStatus !== 'void' })) : [],
    decision,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    events: events
      .filter((e) => e.visibility === 'client')
      .map((e) => ({ ...e, actor: e.actorType === 'organization' ? e.actor : 'NANTA TECH' }))
  };
}
