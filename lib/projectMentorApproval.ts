// Project Lead / Mentor approval gate. While a project's mentor approval is
// 'pending', it cannot be closed as won, lost or put on hold — by hand
// (PATCH /api/projects/[id]) or automatically (PO received, installation
// completed). '' / null = no approval required (legacy projects).
export type MentorApprovalStatus = 'pending' | 'approved' | '';

const GATED = new Set(['won', 'lost', 'on_hold']);

export function isMentorApprovalPending(project: { mentor_approval_status?: string | null }): boolean {
  return project.mentor_approval_status === 'pending';
}

export function mentorApprovalBlock(
  project: { mentor_approval_status?: string | null; project_lead_name?: string | null; status?: string },
  nextStatus: string
): string | null {
  if (!isMentorApprovalPending(project) || !GATED.has(nextStatus) || nextStatus === project.status) return null;
  const who = project.project_lead_name || 'the Project Lead / Mentor';
  return `Waiting for approval from ${who}. This project can't be closed as won, lost or put on hold until they approve it.`;
}
