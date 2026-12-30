import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { demoScheduleStore } from '@/lib/demoScheduleStore';
import { appendProjectTimeline } from '@/lib/projectStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { DemoManagerApproval, DemoScheduleRecord, DemoTechnicalApproval } from '@/lib/types';
import { findUserById } from '@/lib/userStore';
import { approvedStatusFor, resolveDemoApprovalSync } from '@/lib/demoApprovalSync';
import { notifyDemoApproved } from '@/lib/demoApprovalNotify';

// Strict routing (confirmed decision): only the domain manager(s) of the
// assigned technical person's department (Department.managerIds) can
// approve this step — admin/superadmin keep a full override. A demo whose
// assignee has no department, or whose department has no manager set,
// falls back to the old broad "any privileged account" rule so nothing
// gets stuck on an unmapped/legacy record.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body || (body.decision !== 'approved' && body.decision !== 'rejected' && body.decision !== 'modified')) {
    return NextResponse.json({ error: 'A valid decision is required' }, { status: 400 });
  }

  try {
    const records = await demoScheduleStore.list(viewer.username, true);
    const existing = records.find((r) => r.id === id);
    if (!existing) return NextResponse.json({ error: 'Demo not found' }, { status: 404 });

    const isOverride = viewer.role === 'admin' || viewer.role === 'superadmin';
    const assignedPerson = existing.assigned_technical_person_id ? await findUserById(existing.assigned_technical_person_id) : undefined;
    // The assigned engineer's approver: their named reporting manager when
    // they have one, plus their department's managers. Resolved together with
    // the sync setting, which is read off those same approvers.
    const { enabled: syncEnabled, approvers: domainManagers } = await resolveDemoApprovalSync(assignedPerson);

    // Demo Approval Sync: with it on, either side may act first, so the
    // manager can decide while the demo is still pending_technical. With it
    // off the original gate stands — the manager's turn comes second.
    const actingEarly = syncEnabled && existing.status === 'pending_technical';
    if (existing.status !== 'pending_manager' && !actingEarly) {
      return NextResponse.json({ error: 'This request is not awaiting manager approval' }, { status: 400 });
    }

    if (domainManagers.length) {
      const isDomainManager = domainManagers.some((m) => m.username === viewer.username);
      if (!isDomainManager && !isOverride) {
        return NextResponse.json({ error: `Forbidden — only the ${assignedPerson!.department} manager can approve this request` }, { status: 403 });
      }
    } else if (!viewer.isPrivileged) {
      return NextResponse.json({ error: 'Forbidden — manager only' }, { status: 403 });
    }

    const reassignedEngineerId = typeof body.reassignedEngineerId === 'string' ? body.reassignedEngineerId.trim() : '';
    const reassignedEngineer = reassignedEngineerId ? await findUserById(reassignedEngineerId) : undefined;

    const decidedAt = new Date().toISOString();
    const managerApproval: DemoManagerApproval = {
      decision: body.decision,
      remarks: typeof body.remarks === 'string' ? body.remarks.trim() : '',
      reassigned_engineer: reassignedEngineer ? reassignedEngineer.name : '',
      decided_by: viewer.username,
      decided_at: decidedAt
    };

    const patch: Partial<DemoScheduleRecord> = { manager_approval: managerApproval };
    if (reassignedEngineer) {
      patch.assigned_technical_person = reassignedEngineer.name;
      patch.assigned_technical_person_id = reassignedEngineer.id;
    }
    if (typeof body.newScheduledAt === 'string' && body.newScheduledAt) patch.scheduled_at = body.newScheduledAt;

    // A virtual demo has no equipment to raise a challan for, dispatch or get
    // back, so approving it does not hand it to Back Office — it goes straight
    // to waiting for its date. This is also what keeps virtual demos out of
    // the Back Office DC queue, which selects on 'pending_backoffice'.
    if (body.decision === 'approved') patch.status = approvedStatusFor(existing.mode);
    else if (body.decision === 'rejected') patch.status = 'cancelled';
    // 'modified' stays where it is — schedule/engineer changes above apply, a
    // follow-up call approves.

    // Approving early means the assigned person never got to answer, so their
    // side is recorded as auto-approved rather than left blank. Rejection is
    // NOT synced: a reject already cancels the whole request, and writing a
    // fake "approved" for the other party would misreport what happened.
    if (actingEarly && body.decision === 'approved') {
      const syncedTechnical: DemoTechnicalApproval = {
        decision: 'approved',
        availability: 'available',
        remarks: 'Auto-approved — Demo Approval Sync',
        expected_arrival_time: existing.technical_approval?.expected_arrival_time || '',
        decided_by: viewer.username,
        decided_at: decidedAt,
        synced: true
      };
      patch.technical_approval = syncedTechnical;
    }

    // Concurrency guard: both sides may now act at once, so the write
    // re-checks the status this decision was computed against. A lost race
    // returns null rather than overwriting the winner.
    const updated = await demoScheduleStore.update(id, patch, existing.status);
    if (!updated) {
      return NextResponse.json({ error: 'This request was just updated by someone else. Reload and try again.' }, { status: 409 });
    }

    if (body.decision === 'approved') {
      await notifyDemoApproved({ id, demo: updated, byUsername: viewer.username, assignedPersonUsername: assignedPerson?.username, managerUsernames: domainManagers.map((m) => m.username) });
    }

    if (existing.project_id) {
      await appendProjectTimeline(existing.project_id, {
        by: viewer.username,
        stage: 'demo',
        label: `Manager review: ${body.decision}`,
        remarks: managerApproval.remarks
      });
    }
    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'demo',
      entityId: id,
      action: `Manager approval: ${body.decision}${actingEarly ? ' (synced)' : ''}`,
      previousStatus: existing.status,
      newStatus: patch.status || existing.status,
      remarks: managerApproval.remarks,
      ip: getClientIp(request)
    });

    return NextResponse.json(updated);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
