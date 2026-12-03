import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { demoScheduleStore } from '@/lib/demoScheduleStore';
import { isBackOfficeActor } from '@/lib/backOfficeAccess';
import { appendProjectTimeline } from '@/lib/projectStore';
import { notifyUsers } from '@/lib/notificationStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { findUserById } from '@/lib/userStore';

// Back Office rejects a demo that reached it (pending_backoffice) instead of
// raising a Delivery Challan — e.g. the material is not in stock, or the
// request is wrong. Mirrors the manager's own reject: the demo is cancelled,
// with a required reason that everyone involved is told.
//
// Same gate as raising a DC (isBackOfficeActor), and only from
// pending_backoffice: once a DC exists the DC's own Delete / lifecycle
// applies instead.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await isBackOfficeActor(viewer))) return NextResponse.json({ error: 'Forbidden — Back Office only' }, { status: 403 });

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { reason?: unknown } | null;
  const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 1000) : '';
  if (!reason) return NextResponse.json({ error: 'Write why the request is being rejected — sales sees this.' }, { status: 400 });

  try {
    const existing = (await demoScheduleStore.list(viewer.username, true)).find((r) => r.id === id);
    if (!existing) return NextResponse.json({ error: 'Demo not found' }, { status: 404 });
    if (existing.status !== 'pending_backoffice') {
      return NextResponse.json({ error: 'This request is no longer waiting for Back Office — refresh the page.' }, { status: 409 });
    }

    const updated = await demoScheduleStore.update(id, { status: 'cancelled' });

    // Everyone who asked for, approved or would have run the demo.
    const technical = existing.assigned_technical_person_id ? await findUserById(existing.assigned_technical_person_id) : undefined;
    const recipients = [existing.created_by, existing.assigned_rep, technical?.username, existing.manager_approval?.decided_by]
      .filter((u): u is string => !!u && u !== viewer.username);
    if (recipients.length) {
      await notifyUsers(Array.from(new Set(recipients)), {
        title: 'Demo request rejected by Back Office',
        body: `${existing.client_name}${existing.company ? ` (${existing.company})` : ''} — ${reason}`,
        type: 'demo_backoffice_rejected',
        entityType: 'demo',
        entityId: id
      });
    }

    if (existing.project_id) {
      await appendProjectTimeline(existing.project_id, {
        by: viewer.username,
        stage: 'demo',
        label: 'Back Office rejected the demo request',
        remarks: reason
      });
    }
    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'demo',
      entityId: id,
      action: 'Back Office rejected the demo request',
      previousStatus: 'pending_backoffice',
      newStatus: 'cancelled',
      remarks: reason,
      ip: getClientIp(request)
    });

    return NextResponse.json(updated);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
