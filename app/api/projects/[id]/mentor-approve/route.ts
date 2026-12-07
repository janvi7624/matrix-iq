import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { appendProjectTimeline, findProjectById, projectStore } from '@/lib/projectStore';
import { logAudit } from '@/lib/auditLogStore';
import { notifyUsers } from '@/lib/notificationStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { isMentorApprovalPending } from '@/lib/projectMentorApproval';

// Project Lead / Mentor approves a new Sales project. Only the project's own
// lead may approve (superadmin may stand in). Until this runs, the project
// cannot be closed as won / lost / on hold (lib/projectMentorApproval.ts).
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  try {
    const existing = await findProjectById(id);
    if (!existing) return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    if (!isMentorApprovalPending(existing)) {
      return NextResponse.json({ error: 'This project is not waiting for approval' }, { status: 400 });
    }
    if (existing.project_lead_id !== viewer.userId && viewer.role !== 'superadmin') {
      return NextResponse.json({ error: `Only ${existing.project_lead_name || 'the Project Lead / Mentor'} can approve this project` }, { status: 403 });
    }

    await projectStore.update(id, { mentor_approval_status: 'approved', mentor_approved_at: new Date().toISOString() });
    const updated = await appendProjectTimeline(id, {
      by: viewer.username,
      stage: existing.stage,
      label: `Approved by Project Lead / Mentor (${viewer.name || viewer.username})`
    });

    await logAudit({
      by: viewer.username, role: viewer.role, entityType: 'project', entityId: id,
      action: 'Approved as Project Lead / Mentor', previousStatus: 'pending', newStatus: 'approved',
      ip: getClientIp(request)
    });
    await notifyUsers([existing.created_by, existing.sales_person].filter((u) => u && u !== viewer.username), {
      title: 'Project approved',
      body: `${viewer.name || viewer.username} approved ${existing.client_name || existing.company || 'your project'} as Project Lead / Mentor.`,
      type: 'project_mentor_approved', entityType: 'project', entityId: id
    });

    return NextResponse.json(updated ?? (await findProjectById(id)));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
