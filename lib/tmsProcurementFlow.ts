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
