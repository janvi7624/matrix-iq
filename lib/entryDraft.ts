// "Save as draft" and "Don't notify" — the rules shared by Admin Expenses,
// Office Operation Expenses and Marketing Requests.
//
// Pure, no db/fs imports: the API routes, the forms and the unit tests all
// read the same definitions. Naming follows the reimbursement sheet's own
// 'draft' status (lib/reimbursementSheetStore.ts) — a draft is an entry its
// author has started but not yet sent anywhere.
//
// Where the draft lives, per entry type (no new columns were needed — each
// already had a free-text status column that nothing else writes 'draft' to):
//   Admin Expense            reimbursements.approval_status            = 'draft'
//   Office Operation Expense office_operation_expenses.payment_status  = 'draft'
//   Marketing Request        marketing_requests.status                 = 'draft'
// Every existing row already carries a non-draft value there, so nothing
// already in the database becomes a draft.

export const DRAFT_STATUS = 'draft';

function isFalseFlag(value: unknown): boolean {
  return value === false || value === 'false' || value === 0 || value === '0';
}

function isTrueFlag(value: unknown): boolean {
  return value === true || value === 'true' || value === 1 || value === '1';
}

/**
 * Whether the request body asks to save a draft (`draft: true`). Anything
 * else — absent, null, a typo — is an ordinary save, so a client that has
 * never heard of drafts keeps behaving exactly as before.
 */
export function wantsDraft(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  return isTrueFlag((body as Record<string, unknown>).draft);
}

/**
 * Whether this action should send its notifications and emails. Defaults to
 * YES: only an explicit `notify: false` suppresses them, so a missing or
 * malformed flag can never silently swallow a notification somebody needed.
 */
export function shouldNotify(body: unknown): boolean {
  if (!body || typeof body !== 'object') return true;
  return !isFalseFlag((body as Record<string, unknown>).notify);
}

/** The audit-log remark recording that an action deliberately notified nobody. */
export function notificationsSuppressedRemark(actor: string): string {
  return `notifications suppressed by ${actor || 'unknown user'}`;
}

/** Appends the suppression note to an existing remark when notifications were skipped. */
export function withSuppressionRemark(remarks: string, notify: boolean, actor: string): string {
  if (notify) return remarks;
  const note = notificationsSuppressedRemark(actor);
  return remarks ? `${remarks} — ${note}` : note;
}

export type DraftTransition =
  /** A brand-new entry saved as a draft. Nobody is told. */
  | 'create_draft'
  /** A brand-new entry submitted straight away — today's behaviour. */
  | 'create'
  /** An existing draft saved again, still a draft. Nobody is told. */
  | 'update_draft'
  /** An existing draft sent for real: full validation, then the normal notifications. */
  | 'submit_draft'
  /** An already-submitted entry edited — today's edit behaviour. */
  | 'edit';

/**
 * What a save actually does, from whether the entry exists and is a draft,
 * and whether the client asked to keep it as one.
 *
 * `existing` is null for a new entry. The one refused move is turning a
 * submitted entry back into a draft: by then approvers, Accounts or Marketing
 * have already been told about it, and quietly withdrawing it from their
 * queues would leave them holding a notification for something that vanished.
 */
export function resolveDraftTransition(
  existing: { isDraft: boolean } | null,
  draftRequested: boolean
): { ok: true; transition: DraftTransition } | { ok: false; error: string } {
  if (!existing) return { ok: true, transition: draftRequested ? 'create_draft' : 'create' };
  if (existing.isDraft) return { ok: true, transition: draftRequested ? 'update_draft' : 'submit_draft' };
  if (draftRequested) {
    return { ok: false, error: 'This entry has already been submitted and cannot be turned back into a draft' };
  }
  return { ok: true, transition: 'edit' };
}

/** Whether a transition leaves the entry as a draft (and so must never notify). */
export function isDraftTransition(transition: DraftTransition): boolean {
  return transition === 'create_draft' || transition === 'update_draft';
}

/**
 * Whether this save should notify anyone: never for a draft, otherwise
 * unless the author ticked "Don't notify".
 */
export function notifiesOnSave(transition: DraftTransition, notify: boolean): boolean {
  return !isDraftTransition(transition) && notify;
}

const DRAFT_ADMIN_ROLES = new Set(['superadmin', 'admin']);

/** Admins see every draft, not only their own. */
export function isDraftAdminRole(role: string): boolean {
  return DRAFT_ADMIN_ROLES.has(role);
}

/**
 * Who may see a draft: its author, and admins. Everyone else — approvers,
 * Accounts, Marketing, assignees — only ever sees submitted entries.
 */
export function canSeeDraft(viewer: { username: string; role: string }, authorUsername: string): boolean {
  if (isDraftAdminRole(viewer.role)) return true;
  return !!authorUsername && viewer.username.toLowerCase() === authorUsername.toLowerCase();
}
