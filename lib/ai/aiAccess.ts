// Change A: who may administer the AI features, and what the run log is
// allowed to show them.
//
// Pure functions over a viewer, so the rules can be tested exhaustively
// without a request, a session or a database — and so a route cannot
// accidentally express a different rule than the one that was reviewed.

/**
 * The AI admin screens: Settings, Scoring Rules, and the Run Log.
 *
 * A STRICT ROLE LIST, deliberately not `manageSettings`.
 *
 * `manageSettings` is true for every `manager` in the company (see
 * SEED_ROLES in lib/roleStore.ts — Manager carries manageSettings,
 * manageUsers, manageRoles and manageDepartments). Gating on it would hand
 * the provider choice, the spend log and the scoring weights to every
 * department manager, which is both wrong and the kind of wrong that looks
 * fine in review because the capability name sounds narrow.
 *
 * Same reasoning, and the same shape, as PRODUCT_MANAGER_ADMIN_ROLES in
 * app/api/admin/product-managers/route.ts and the FEEDBACK_ADMIN_ROLES it
 * cites.
 *
 * Note also what is NOT consulted: `isPrivileged`. That flag is true for
 * every manager too, so any generic-privilege bypass reopens exactly the
 * hole this list closes.
 */
export const AI_ADMIN_ROLES: readonly string[] = ['superadmin', 'admin'] as const;

export function canAdministerAi(role: string): boolean {
  return AI_ADMIN_ROLES.includes(role);
}

export interface KnowledgeViewer {
  role: string;
  /** Departments this viewer manages, from departmentsManagedBy(). */
  managedDepartmentIds: string[];
}

/**
 * The knowledge screens stay with DEPARTMENT MANAGERS, scoped to their own
 * department only.
 *
 * An AI admin may reach any department's knowledge — somebody has to be able
 * to fix a department whose manager has left. A department manager may reach
 * exactly the departments they manage, and no others: two managers editing
 * each other's pricing rules is the failure this prevents, and it is not
 * hypothetical, because knowledge entries carry prices.
 */
export function canViewKnowledgeForDepartment(viewer: KnowledgeViewer, departmentId: string): boolean {
  if (canAdministerAi(viewer.role)) return true;
  if (!departmentId) return false;
  return viewer.managedDepartmentIds.includes(departmentId);
}

/**
 * Approving a draft is the same scope as viewing it.
 *
 * Kept as its own function rather than aliased, because "who may approve"
 * is a question people will come back and change — superadmin-only backstop,
 * a second approver, an approval window — and it should have a place to be
 * changed that does not also silently change who can read.
 */
export function canApproveKnowledgeForDepartment(viewer: KnowledgeViewer, departmentId: string): boolean {
  return canViewKnowledgeForDepartment(viewer, departmentId);
}

/** The shape the run log reads from ai_runs. */
export interface AiRunRow {
  id: string;
  lead_id: string | null;
  department_id: string | null;
  purpose: string;
  provider: string;
  model: string;
  status: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_usd: string | number;
  latency_ms: number;
  attempts: number;
  retrieval_mode: string;
  usage_unknown?: boolean;
  error_message: string;
  created_at: string;
  output_json?: unknown;
  raw_prompt?: string | null;
}

export type RedactedAiRunRow = Omit<AiRunRow, 'output_json' | 'raw_prompt'> & {
  output_json?: unknown;
  /** Why the payload is absent, when it is. */
  redacted?: string;
};

/**
 * Strip the payload from a run the viewer may count but not read.
 *
 * ai_runs.output_json holds the model's analysis of a specific customer:
  * their budget, their timeline, quotes from what they wrote. The metadata —
 * provider, tokens, cost, latency, status — is what makes the log useful for
 * operations, and it carries no customer content. So the two are separated
 * rather than the row being hidden outright: a department manager can still
 * see that their department made 40 calls costing $2.10 with 3 failures,
 * which is the question the log exists to answer, without reading anybody's
 * enquiry.
 *
 * AI admins see everything. Everyone else sees the payload only for their own
 * departments' runs. raw_prompt is never returned to anyone through this
 * path — it is off by default, and when it is on it holds the whole prompt
 * including the conversation verbatim.
 */
export function redactRunForViewer(
  run: AiRunRow,
  viewer: { role: string; managedDepartmentIds: string[] }
): RedactedAiRunRow {
  const { output_json, raw_prompt, ...metadata } = run;
  void raw_prompt;

  if (canAdministerAi(viewer.role)) {
    return { ...metadata, output_json };
  }

  const ownDepartment = Boolean(run.department_id) && viewer.managedDepartmentIds.includes(run.department_id as string);
  if (ownDepartment) {
    return { ...metadata, output_json };
  }

  return {
    ...metadata,
    redacted: "Analysis output is visible to AI administrators, and to the managers of the run's own department."
  };
}

export function redactRunsForViewer(
  runs: AiRunRow[],
  viewer: { role: string; managedDepartmentIds: string[] }
): RedactedAiRunRow[] {
  return runs.map((run) => redactRunForViewer(run, viewer));
}
