import type { TmsDeliveryStatus, TmsProcurementRecord, TmsPurchaseStatus } from './types';

// The procurement workflow as a person sees it — the steps a purchase goes
// through and the one or two sensible things to do next at each — so the UI
// can offer buttons ("Approve", "Mark as ordered") instead of a raw dropdown
// of every status. Pure and client-safe. The API still accepts any status
// (app/api/tms/procurement/[id]); the manual dropdowns remain for corrections.

export const PROCUREMENT_STEPS: { key: string; label: string }[] = [
  { key: 'requested', label: 'Requested' },
  { key: 'quotation', label: 'Quotation' },
  { key: 'approval', label: 'Approval' },
  { key: 'approved', label: 'Approved' },
  { key: 'po', label: 'PO created' },
  { key: 'ordered', label: 'Ordered' },
  { key: 'received', label: 'Received' }
];

/** Index of the step the record is on (into PROCUREMENT_STEPS); -1 when cancelled. */
export function currentStepIndex(r: Pick<TmsProcurementRecord, 'purchase_status' | 'delivery_status'>): number {
  if (r.purchase_status === 'cancelled') return -1;
  if (r.delivery_status === 'received') return 6;
  const map: Record<Exclude<TmsPurchaseStatus, 'cancelled'>, number> = {
    requested: 0,
    quotation_required: 1,
    quotation_received: 1,
    approval_pending: 2,
    approved: 3,
    po_created: 4,
    ordered: 5
  };
  return map[r.purchase_status];
}

export type ProcurementActionTone = 'approve' | 'reject' | 'primary' | 'secondary';

export interface ProcurementAction {
  key: string;
  label: string;
  tone: ProcurementActionTone;
  /** What the action sends to PATCH /api/tms/procurement/[id]. 'reject' is built by decisionPatch(). */
  patch?: { purchaseStatus?: TmsPurchaseStatus; deliveryStatus?: TmsDeliveryStatus };
  /** One line under the buttons explaining what this step means. */
  hint?: string;
}

/** The next steps that make sense from where the record is now. */
export function nextActions(r: Pick<TmsProcurementRecord, 'purchase_status' | 'delivery_status'>): ProcurementAction[] {
  switch (r.purchase_status) {
    case 'requested':
      return [
        { key: 'ask-quote', label: 'Ask vendor for quotation', tone: 'primary', patch: { purchaseStatus: 'quotation_required' } },
        { key: 'send-approval', label: 'Send for approval', tone: 'secondary', patch: { purchaseStatus: 'approval_pending' } }
      ];
    case 'quotation_required':
      return [{ key: 'quote-in', label: 'Quotation received', tone: 'primary', patch: { purchaseStatus: 'quotation_received' }, hint: 'Upload the vendor quotation on the right, then mark it received.' }];
    case 'quotation_received':
      return [{ key: 'send-approval', label: 'Send for approval', tone: 'primary', patch: { purchaseStatus: 'approval_pending' } }];
    case 'approval_pending':
      return [
        { key: 'approve', label: 'Approve', tone: 'approve' },
        { key: 'reject', label: 'Reject', tone: 'reject' }
      ];
    case 'approved':
      return [
        { key: 'po', label: 'PO created', tone: 'primary', patch: { purchaseStatus: 'po_created' } },
        { key: 'ordered', label: 'Mark as ordered', tone: 'secondary', patch: { purchaseStatus: 'ordered' } }
      ];
    case 'po_created':
      return [{ key: 'ordered', label: 'Mark as ordered', tone: 'primary', patch: { purchaseStatus: 'ordered' } }];
    case 'ordered':
      if (r.delivery_status === 'received') return [];
      return [
        { key: 'received', label: 'Mark as received', tone: 'approve', patch: { deliveryStatus: 'received' } },
        ...(r.delivery_status === 'partially_received'
          ? []
          : [{ key: 'partial', label: 'Partly received', tone: 'secondary' as const, patch: { deliveryStatus: 'partially_received' as const } }])
      ];
    case 'cancelled':
      return [{ key: 'reopen', label: 'Reopen request', tone: 'secondary', patch: { purchaseStatus: 'requested', deliveryStatus: 'pending' } }];
  }
}

/**
 * Approve / reject as one PATCH body. There is no separate "rejected"
 * status: a rejected purchase is Cancelled (purchase and delivery), and the
 * reason is appended to the record's remarks so it stays on the record.
 */
export function decisionPatch(
  r: Pick<TmsProcurementRecord, 'remarks'>,
  decision: 'approve' | 'reject',
  remark: string,
  by: string,
  today: string
): Record<string, unknown> {
  const note = remark.trim() ? `${decision === 'approve' ? 'Approved' : 'Rejected'} by ${by} on ${today}: ${remark.trim()}` : '';
  const remarks = note ? [r.remarks?.trim(), note].filter(Boolean).join('\n') : undefined;
  return decision === 'approve'
    ? { purchaseStatus: 'approved', ...(remarks !== undefined ? { remarks } : {}) }
    : { purchaseStatus: 'cancelled', deliveryStatus: 'cancelled', remarks };
}

// ---------------------------------------------------------------------------
// Who acts at each step — so every screen can say "waiting on <name>" instead
// of leaving people to guess whose turn it is.
//
// The approver of a procurement purchase is the PROJECT MANAGER of the
// project it is for. Admins / superadmins may also decide (an override for
// when the manager is away). Everything else — asking vendors, PO, ordering,
// receiving — is the tech team's job (whoever raised the request / works on the project).
// ---------------------------------------------------------------------------

export interface ProcurementPeople {
  /** Project manager of the record's project — the approver. */
  approverId: string;
  approverName: string;
}

export function isProcurementOverrideRole(role: string): boolean {
  return role === 'admin' || role === 'superadmin';
}

/** May this user approve / reject the purchase? */
export function canDecideProcurement(viewer: { id: string; role: string }, people: ProcurementPeople): boolean {
  if (isProcurementOverrideRole(viewer.role)) return true;
  return !!people.approverId && people.approverId === viewer.id;
}

export interface WaitingOn {
  /** Who, in words: a person's name or a team. */
  who: string;
  /** What they need to do, short. */
  what: string;
  /** The approval step — the one step a specific person owns. */
  isApproval: boolean;
}

export function waitingOn(r: Pick<TmsProcurementRecord, 'purchase_status' | 'delivery_status'>, people: ProcurementPeople): WaitingOn | null {
  const team = 'Tech team';
  const approver = people.approverName ? `${people.approverName} (Project Manager)` : 'Project Manager (not set on project)';
  switch (r.purchase_status) {
    case 'requested': return { who: team, what: 'Get a vendor quotation or send for approval', isApproval: false };
    case 'quotation_required': return { who: team, what: 'Collect the vendor quotation', isApproval: false };
    case 'quotation_received': return { who: team, what: 'Send for approval', isApproval: false };
    case 'approval_pending': return { who: approver, what: 'Approve or reject', isApproval: true };
    case 'approved': return { who: team, what: 'Raise PO / place order', isApproval: false };
    case 'po_created': return { who: team, what: 'Place the order', isApproval: false };
    case 'ordered':
      return r.delivery_status === 'received' ? null : { who: team, what: 'Mark items received when they arrive', isApproval: false };
    case 'cancelled': return null;
  }
}

/** The amount that will actually be paid: final, else quoted, else the estimate. */
export function payableAmount(r: Pick<TmsProcurementRecord, 'final_cost' | 'quoted_cost' | 'estimated_cost' | 'quantity'>): { amount: number; basis: 'final' | 'quoted' | 'estimated' | 'none' } {
  if (r.final_cost) return { amount: r.final_cost, basis: 'final' };
  if (r.quoted_cost) return { amount: r.quoted_cost, basis: 'quoted' };
  if (r.estimated_cost) return { amount: r.estimated_cost, basis: 'estimated' };
  return { amount: 0, basis: 'none' };
}

/** Plain-language guide shown on the list page. */
export const PROCUREMENT_GUIDE: { step: string; who: string; where: string }[] = [
  { step: '1. Raise the need', who: 'Engineer / requester', where: 'BOM Requests → New request (or "New Procurement Entry" here)' },
  { step: '2. Department approval', who: 'Your department manager', where: 'BOM Requests → open the request → Approve' },
  { step: '3. Get vendor quotation', who: 'Tech team', where: 'Open the record → upload quotation → "Quotation received"' },
  { step: '4. Purchase approval', who: 'Project Manager of that project (Admin can override)', where: 'Here → "Waiting on me" tile → Approve / Reject' },
  { step: '5. PO & order', who: 'Tech team', where: 'Open the record → "PO created" → "Mark as ordered"' },
  { step: '6. Vendor payment', who: 'Accounts team', where: 'Automatic — once approved it appears in Accounts → Payments; Accounts pays and marks it Paid there' },
  { step: '7. Receive items', who: 'Tech team', where: 'Open the record → "Mark as received"' }
];
