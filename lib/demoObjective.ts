// The technical person reads the objective first and approves the demo from it,
// so a request cannot go for approval without one. A draft may still be saved
// without it, like the address and the products. Shared by the form and the
// API routes so both sides agree on what counts.

/** Long enough that "demo", "-" or "test" is not accepted as an objective. */
export const DEMO_OBJECTIVE_MIN = 20;

/** What is wrong with the objective, or '' when it is fine. */
export function demoObjectiveProblem(objective: unknown): string {
  const text = typeof objective === 'string' ? objective.trim().replace(/\s+/g, ' ') : '';
  if (!text) return 'Write the demo objective — what the client needs and what to show. The technical person decides from this.';
  if (text.length < DEMO_OBJECTIVE_MIN) {
    return `Write a little more in the demo objective (at least ${DEMO_OBJECTIVE_MIN} characters) — what the client needs and what to show.`;
  }
  return '';
}
