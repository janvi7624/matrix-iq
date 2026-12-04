// A project that is Won or Lost has left the pipeline. "Close Project → Won"
// sets only the status — the stage stays wherever the deal was (often
// Negotiation) — so every stage-based pipeline count must check the status
// too, or a closed deal keeps showing up as an open Negotiation, its
// quotations keep counting as "sent", and its visits/demos as "upcoming".

export function isProjectClosed(p: { status: string }): boolean {
  return p.status === 'won' || p.status === 'lost';
}

/** Ids of the Won/Lost projects in a list. */
export function closedProjectIds(projects: { id: string; status: string }[]): Set<string> {
  return new Set(projects.filter(isProjectClosed).map((p) => p.id));
}

/** True when a visit/demo/etc. belongs to a project that is already Won or Lost. */
export function belongsToClosedProject(item: { project_id?: string | null }, closedIds: Set<string>): boolean {
  return !!item.project_id && closedIds.has(item.project_id);
}
