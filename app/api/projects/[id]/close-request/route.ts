import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { canAccessProject, findProjectById } from '@/lib/projectStore';
import { createCloseRequest, listCloseRequests, CloseRequestError } from '@/lib/projectCloseRequestStore';
import { canDecideCloseRequest, closeRequestApprovers } from '@/lib/projectCloseRequestAccess';
import { findUserByUsername } from '@/lib/userStore';
import { db } from '@/lib/db';
import { logAudit } from '@/lib/auditLogStore';
import { notifyUsers } from '@/lib/notificationStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';

// Close Project → "Other". GET: the project's close requests (audit trail)
// and whether this viewer may decide the pending one. POST: ask to close.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  try {
    const project = await findProjectById(id);
    if (!project || !(await canAccessProject(viewer.username, project))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const requests = await listCloseRequests(id);
    const pending = requests.find((r) => r.status === 'pending');
    const canDecide = pending ? await canDecideCloseRequest(viewer, pending) : false;
    return NextResponse.json({ requests, canDecide });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { reason?: string };
  try {
    const project = await findProjectById(id);
    if (!project || !(await canAccessProject(viewer.username, project))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (project.status === 'won' || project.status === 'lost') return NextResponse.json({ error: 'This project is already closed.' }, { status: 400 });
    const actor = await findUserByUsername(viewer.username);
    if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const created = await createCloseRequest({ projectId: id, reason: String(body.reason || ''), requestedBy: actor.id });
    await db.ProjectTimelineEvent.create(
      { project_id: id, at: new Date(), by: viewer.username, stage: project.stage, label: 'Close requested (Other) — awaiting manager approval', remarks: created.reason } as never
    );
    await logAudit({
      by: viewer.username, role: viewer.role, entityType: 'project', entityId: id,
      action: 'Close requested (Other)', previousStatus: project.status, newStatus: 'close_pending_approval',
      remarks: created.reason, ip: getClientIp(request)
    });
    const approvers = (await closeRequestApprovers(actor)).filter((u) => u !== viewer.username);
    const label = project.project_name || project.client_name || 'Project';
    await notifyUsers(approvers, {
      title: 'Project close awaiting your approval',
      body: `"${label}"\nRequested by: ${viewer.name}\nReason: ${created.reason}`,
      type: 'project_close_request',
      entityType: 'project',
      entityId: id
    });
    return NextResponse.json({ request: created });
  } catch (error) {
    if (error instanceof CloseRequestError) return NextResponse.json({ error: error.message }, { status: 400 });
    return apiErrorResponse(error);
  }
}
