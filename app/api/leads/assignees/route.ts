import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { listUsers } from '@/lib/userStore';
import { canAssignLeads, canViewRole } from '@/lib/permissions';
import { isSalesPerson } from '@/lib/leadAssignee';
import { apiErrorResponse } from '@/lib/apiError';

// The reps a lead may be assigned to, for the assignment dropdown. Separate
// from /api/users/lite (every active user in the org) because routing a sales
// lead to, say, an Accounts clerk is a mistake the UI shouldn't offer.
//
// Only callable by someone who can actually assign — otherwise this is just a
// staff directory endpoint open to every login.
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  if (!(await canAssignLeads(viewer))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const users = await listUsers();

    const candidates = users.filter((u) => u.status === 'active' && canViewRole(viewer.role, u.role));

    // Exactly the rule assignLeads() enforces on the way back in — same
    // helper, so this list can never offer a name the write path will refuse.
    let assignable = candidates.filter(isSalesPerson);

    // Fallback rather than a dead dropdown: if no sales department exists in
    // this deployment, offer everyone the viewer may see. Better to let a
    // manager pick than to make the feature unusable because the department
    // names don't match the seed. assertLeadAssignee() stands down on the
    // same condition (salesTeamExists), so the two stay in step.
    //
    // NOTE this list no longer widens to "departments this viewer manages".
    // It used to, which let a non-sales manager route leads to their own
    // team — a Technical manager assigning leads to engineers. A renamed
    // sales team is still covered, by the fallback above.
    const usedFallback = assignable.length === 0;
    if (usedFallback) assignable = candidates;

    return NextResponse.json({
      usedFallback,
      assignees: assignable
        .map((u) => ({
          id: u.id,
          username: u.username,
          name: u.name || u.username,
          department: u.department,
          designation: u.designation
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
