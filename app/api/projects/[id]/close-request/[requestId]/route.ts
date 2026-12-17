import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { findProjectById } from '@/lib/projectStore';
import { decideCloseRequest, findCloseRequest, CloseRequestError } from '@/lib/projectCloseRequestStore';
import { canDecideCloseRequest } from '@/lib/projectCloseRequestAccess';
import { findUserByUsername, findUserById } from '@/lib/userStore';
import { db } from '@/lib/db';
import { logAudit } from '@/lib/auditLogStore';
import { notifyUsers } from '@/lib/notificationStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';

// Approve / reject a Close Project → "Other" request. Approving closes the
// project (left out of the requester's health score).
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string; requestId: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id, requestId } = await params;
  const body = (await request.json().catch(() => ({}))) as { decision?: string; remark?: string };
  if (body.decision !== 'approve' && body.decision !== 'reject') return NextResponse.json({ error: 'decision must be approve or reject' }, { status: 400 });
  const remark = String(body.remark || '').trim();
  if (body.decision === 'reject' && !remark) return NextResponse.json({ error: 'Add a remark explaining the rejection.' }, { status: 400 });

  try {
    const existing = await findCloseRequest(requestId);
    if (!existing || existing.project_id !== id) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (!(await canDecideCloseRequest(viewer, existing))) return NextResponse.json({ error: 'Only the requester’s manager or an admin can decide this.' }, { status: 403 });
    const decider = await findUserByUsername(viewer.username);
    if (!decider) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const decided = await decideCloseRequest({ id: requestId, decision: body.decision, deciderId: decider.id, remark });
    const project = await findProjectById(id);
    const approved = decided.status === 'approved';
    await db.ProjectTimelineEvent.create(
      { project_id: id, at: new Date(), by: viewer.username, stage: project?.stage || 'closed_lost', label: approved ? 'Close (Other) approved — project closed' : 'Close (Other) rejected', remarks: remark } as never
    );
    await logAudit({
      by: viewer.username, role: viewer.role, entityType: 'project', entityId: id,
      action: approved ? 'Close request (Other) approved' : 'Close request (Other) rejected',
      previousStatus: 'close_pending_approval', newStatus: approved ? 'lost' : (project?.status || ''),
      remarks: `${decided.reason}${remark ? ` — ${remark}` : ''}`, ip: getClientIp(request)
    });
    const requester = decided.requested_by ? await findUserById(decided.requested_by) : null;
    if (requester && requester.username !== viewer.username) {
      await notifyUsers([requester.username], {
        title: approved ? 'Project close approved' : 'Project close rejected',
        body: `"${project?.project_name || project?.client_name || 'Project'}"\nBy: ${viewer.name}${remark ? `\nRemark: ${remark}` : ''}`,
        type: 'project_close_request',
        entityType: 'project',
        entityId: id
      });
    }
    return NextResponse.json({ request: decided, project });
  } catch (error) {
    if (error instanceof CloseRequestError) return NextResponse.json({ error: error.message }, { status: 400 });
    return apiErrorResponse(error);
  }
}
