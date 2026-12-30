import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { demoScheduleStore } from '@/lib/demoScheduleStore';
import { appendProjectTimeline } from '@/lib/projectStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { DemoManagerApproval, DemoScheduleRecord, DemoTechnicalApproval } from '@/lib/types';
import { findUserById, findUsersByIds } from '@/lib/userStore';
import { notifyUsers } from '@/lib/notificationStore';
import { sendDemoLifecycleEmail } from '@/lib/email/notifications';
import { approvedStatusFor, resolveDemoApprovalSync } from '@/lib/demoApprovalSync';
import { notifyDemoApproved } from '@/lib/demoApprovalNotify';

// Strict routing (confirmed decision, tightened further on request): once a
// real person is selected as assigned_technical_person_id, only THAT
// account can respond to this step — admin/superadmin keep a full override,
// nobody else does (not Manager, not "any technical-role account"). A demo
// with no resolvable assignee (legacy record, or one nobody's assigned yet)
// requires an admin/superadmin override too, rather than falling back to a
// broad "any technical/privileged account" rule — an unassigned demo simply
// can't be accepted by anyone else until it's assigned or an admin steps in.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body || (body.decision !== 'approved' && body.decision !== 'rejected' && body.decision !== 'reschedule')) {
    return NextResponse.json({ error: 'A valid decision is required' }, { status: 400 });
  }

  try {
    const records = await demoScheduleStore.list(viewer.username, true);
    const existing = records.find((r) => r.id === id);
    if (!existing) return NextResponse.json({ error: 'Demo not found' }, { status: 404 });
    if (existing.status !== 'pending_technical') {
      return NextResponse.json({ error: 'This request is not awaiting technical approval' }, { status: 400 });
    }

    const isOverride = viewer.role === 'admin' || viewer.role === 'superadmin';
    const assignedPerson = existing.assigned_technical_person_id ? await findUserById(existing.assigned_technical_person_id) : undefined;
    if (assignedPerson) {
      if (assignedPerson.username !== viewer.username && !isOverride) {
        return NextResponse.json({ error: `Forbidden — only ${assignedPerson.name} can respond to this request` }, { status: 403 });
      }
    } else if (!isOverride) {
      return NextResponse.json({ error: 'Forbidden — this request has no assigned technical person yet; ask an admin to assign one' }, { status: 403 });
    }

    // Demo Approval Sync, read off the assigned person's manager(s). On, an
    // acceptance here carries the demo past the manager step entirely.
    const { enabled: syncEnabled, approvers: managers } = await resolveDemoApprovalSync(assignedPerson);

    const decidedAt = new Date().toISOString();
    const technicalApproval: DemoTechnicalApproval = {
      decision: body.decision,
      availability: body.availability === 'available' || body.availability === 'not_available' ? body.availability : '',
      remarks: typeof body.remarks === 'string' ? body.remarks.trim() : '',
      expected_arrival_time: typeof body.expectedArrivalTime === 'string' ? body.expectedArrivalTime : '',
      decided_by: viewer.username,
      decided_at: decidedAt
    };

    const patch: Partial<DemoScheduleRecord> = { technical_approval: technicalApproval };
    const syncedThrough = syncEnabled && body.decision === 'approved';
    if (syncedThrough) {
      patch.status = approvedStatusFor(existing.mode);
      // The manager's approval is not required, but their side must still read
      // correctly rather than sit blank — recorded as auto-approved, with
      // decided_by naming the action that actually triggered it. Rejection is
      // never synced: a reject cancels on its own.
      const syncedManager: DemoManagerApproval = {
        decision: 'approved',
        remarks: 'Auto-approved — Demo Approval Sync',
        reassigned_engineer: '',
        decided_by: viewer.username,
        decided_at: decidedAt,
        synced: true
      };
      patch.manager_approval = syncedManager;
    } else if (body.decision === 'approved') patch.status = 'pending_manager';
    else if (body.decision === 'rejected') patch.status = 'cancelled';
    else if (body.decision === 'reschedule' && typeof body.newScheduledAt === 'string' && body.newScheduledAt) {
      patch.scheduled_at = body.newScheduledAt;
    }

    // Concurrency guard — with sync on the manager may be acting on this same
    // record at the same moment; a lost race must not overwrite the winner.
    const updated = await demoScheduleStore.update(id, patch, 'pending_technical');
    if (!updated) {
      return NextResponse.json({ error: 'This request was just updated by someone else. Reload and try again.' }, { status: 409 });
    }

    if (syncedThrough) {
      await notifyDemoApproved({ id, demo: updated, byUsername: viewer.username, assignedPersonUsername: assignedPerson?.username, managerUsernames: managers.map((m) => m.username) });
    } else if (body.decision === 'approved' && assignedPerson && managers.length) {
      // Notify whoever can actually approve the next step — the same
      // approversFor the manager-approval route checks: the engineer's
      // reporting manager when set, plus their department manager(s).
      await notifyUsers(managers.map((m) => m.username), {
        title: 'Demo request needs your approval',
        body: `${existing.client_name}${existing.company ? ` (${existing.company})` : ''} — confirmed by ${assignedPerson.name}`,
        type: 'demo_manager_approval',
        entityType: 'demo',
        entityId: id
      });
      const managerUsers = await findUsersByIds(managers.map((m) => m.id));
      managerUsers.forEach((managerUser) => {
        if (managerUser.email) {
          void sendDemoLifecycleEmail({
            name: managerUser.name,
            email: managerUser.email,
            event: 'manager_approval',
            clientName: existing.client_name,
            company: existing.company,
            scheduledAt: existing.scheduled_at,
            detail: `Confirmed by ${assignedPerson.name}`
          });
        }
      });
    }

    if (existing.project_id) {
      await appendProjectTimeline(existing.project_id, {
        by: viewer.username,
        stage: 'demo',
        label: `Technical availability: ${body.decision}`,
        remarks: technicalApproval.remarks
      });
    }
    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'demo',
      entityId: id,
      action: `Technical approval: ${body.decision}${syncedThrough ? ' (synced)' : ''}`,
      previousStatus: 'pending_technical',
      newStatus: patch.status || 'pending_technical',
      remarks: technicalApproval.remarks,
      ip: getClientIp(request)
    });

    return NextResponse.json(updated);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
