import type { ReimbursementSheetRecord, ReimbursementSheetStatus, TimelineStep } from './types';

// The approval steps of a reimbursement sheet, for the reimbursement page and
// the Accounts payment drawer.
//
// Each step's state comes from the sheet's STATUS, never from its dates. Dates
// mislead: older sheets have no submitted_at, HR asking for changes also fills
// hr_reviewed_at, and a resubmitted sheet still carries the last round's dates.

type Sheet = Pick<
  ReimbursementSheetRecord,
  | 'status' | 'creator_name' | 'submitted_at'
  | 'manager_name' | 'manager_action_at' | 'manager_remarks'
  | 'hr_reviewer_name' | 'hr_reviewed_at' | 'hr_remarks'
  | 'accounts_handler_name' | 'accounts_completed_at' | 'payment_reference'
>;

/** Which step the sheet is at: 1 manager, 2 HR, 3 payment, 4 finished. */
const AT: Record<Exclude<ReimbursementSheetStatus, 'draft'>, number> = {
  submitted: 1,
  manager_change_requested: 1,
  manager_approved: 2,
  hr_change_requested: 2,
  hr_approved: 3,
  payment_done: 4
};

const quote = (text: string | null) => (text ? `“${text}”` : null);

export function reimbursementTimeline(s: Sheet): TimelineStep[] {
  if (s.status === 'draft') return [];
  const at = AT[s.status];
  const returned = s.status === 'manager_change_requested' || s.status === 'hr_change_requested';
  // A department manager's own sheet goes straight to HR (submitDirectToHr).
  const skippedManager = at > 1 && !s.manager_name && !s.manager_action_at;

  const step = (index: number, label: string, done: string, waiting: string, who: { at: string | null; by: string | null; note: string | null }): TimelineStep => {
    if (index < at) return { label, state: 'done', status: done, ...who };
    if (index > at) return { label, state: 'later', status: 'Not started', at: null };
    if (returned) return { label, state: 'returned', status: 'Changes asked', headline: `Sent back to ${s.creator_name || 'the employee'} for changes`, ...who };
    return { label, state: 'current', status: 'Waiting', headline: waiting, at: null };
  };

  return [
    { label: 'Submitted', state: 'done', status: 'Done', at: s.submitted_at, by: s.creator_name },
    skippedManager
      ? { label: 'Manager approval', state: 'skipped', status: 'Not needed', at: null, note: 'Went straight to HR' }
      : step(1, 'Manager approval', 'Approved', 'Waiting for manager approval', { at: s.manager_action_at, by: s.manager_name, note: quote(s.manager_remarks) }),
    step(2, 'HR approval', 'Approved', 'Waiting for HR approval', { at: s.hr_reviewed_at, by: s.hr_reviewer_name, note: quote(s.hr_remarks) }),
    step(3, 'Payment', 'Paid', 'Waiting for Accounts to pay', { at: s.accounts_completed_at, by: s.accounts_handler_name, note: s.payment_reference ? `Ref: ${s.payment_reference}` : null })
  ];
}
