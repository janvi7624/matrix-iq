import { composeDemoAddress, demoAddressProblem } from '@/lib/demoAddress';
import { cleanDemoProductName } from '@/lib/domainProducts';
import { demoObjectiveProblem } from '@/lib/demoObjective';
import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { demoScheduleStore } from '@/lib/demoScheduleStore';
import { appendProjectTimeline } from '@/lib/projectStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { DemoPriority, DemoProductLine, DemoRequestStatus, DemoScheduleRecord, DomainKey } from '@/lib/types';
import { findUserById } from '@/lib/userStore';
import { notifyUsers } from '@/lib/notificationStore';
import { sendDemoLifecycleEmail } from '@/lib/email/notifications';

// The sales person edits their own demo request (client, products, date,
// technical person, …).
//
// Editable until Back Office has raised a Delivery Challan — after that the
// material is physically committed and the DC's own lifecycle applies.
// If anyone has already approved it (technical or manager), the edit sends
// the request BACK to the start of the chain: both approvals are cleared and
// it waits for technical approval again, so nobody signs off a demo that has
// changed under them. A draft stays a draft.

const EDITABLE: DemoRequestStatus[] = ['draft', 'pending_technical', 'pending_manager', 'pending_backoffice', 'ready_for_demo'];
const VALID_DOMAINS: DomainKey[] = ['av', 'robotics', 'ai', 'si', 'visitiq'];
const VALID_PRIORITY: DemoPriority[] = ['low', 'medium', 'high'];

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}
function toProductLines(value: unknown): DemoProductLine[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is { product: unknown; quantity: unknown } => v && typeof v === 'object')
    .map((v) => ({ product: typeof v.product === 'string' ? cleanDemoProductName(v.product) : '', quantity: Math.max(1, Number(v.quantity) || 1) }))
    .filter((v) => v.product);
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  try {
    const existing = (await demoScheduleStore.list(viewer.username, true)).find((r) => r.id === id);
    if (!existing) return NextResponse.json({ error: 'Demo not found' }, { status: 404 });
    if (!viewer.isPrivileged && existing.created_by !== viewer.username) {
      return NextResponse.json({ error: 'Only the sales person who requested this demo can edit it.' }, { status: 403 });
    }
    if (!EDITABLE.includes(existing.status)) {
      return NextResponse.json({ error: 'This demo can no longer be edited — a Delivery Challan exists or it is finished.' }, { status: 409 });
    }

    const clientName = str(body.clientName);
    const scheduledAt = str(body.scheduledAt);
    if (!clientName || !scheduledAt) return NextResponse.json({ error: 'Client name and demo date/time are required.' }, { status: 400 });

    const techId = str(body.assignedTechnicalPersonId);
    const person = techId ? await findUserById(techId) : undefined;
    if (techId && !person) return NextResponse.json({ error: 'That technical person could not be found.' }, { status: 400 });
    if (existing.status !== 'draft' && !person) {
      return NextResponse.json({ error: 'Choose the technical person — they are the one who approves this demo.' }, { status: 400 });
    }


    // Back Office ships material from this: an on-site request going for
    // approval needs a full address + PIN, and every request needs the
    // products listed (not typed into "Why this demo").
    const addressParts = {
      addressLine: typeof body.addressLine === 'string' ? body.addressLine : '',
      city: typeof body.city === 'string' ? body.city : '',
      state: typeof body.state === 'string' ? body.state : '',
      pincode: typeof body.pincode === 'string' ? body.pincode : ''
    };
    const hasAddressParts = Object.values(addressParts).some((v) => v.trim());
    if (existing.status !== 'draft') {
      if (body.mode !== 'virtual') {
        const problem = demoAddressProblem(addressParts);
        if (problem) return NextResponse.json({ error: problem }, { status: 400 });
      }
      if (toProductLines(body.productsRequired).length === 0) {
        return NextResponse.json({ error: 'Add the products going for the demo (product + quantity) — Back Office raises the challan from this list.' }, { status: 400 });
      }
      const objectiveProblem = demoObjectiveProblem(body.demoObjective);
      if (objectiveProblem) return NextResponse.json({ error: objectiveProblem }, { status: 400 });
    }
    const wasApproved = existing.status !== 'draft' && existing.status !== 'pending_technical';
    const restart = existing.status !== 'draft';
    const previousStatus = existing.status;

    const patch: Partial<DemoScheduleRecord> = {
      quotation_id: str(body.quotationId),
      client_name: clientName,
      company: str(body.company),
      location: hasAddressParts ? composeDemoAddress(addressParts) : str(body.location),
      mode: body.mode === 'virtual' ? 'virtual' : 'onsite',
      product_domains: Array.isArray(body.productDomains) ? body.productDomains.filter((d: unknown): d is DomainKey => VALID_DOMAINS.includes(d as DomainKey)) : existing.product_domains,
      products_required: toProductLines(body.productsRequired),
      priority: VALID_PRIORITY.includes(body.priority) ? body.priority : existing.priority,
      assigned_technical_person_id: person ? person.id : '',
      assigned_technical_person: person ? person.name || person.username : '',
      technical_members: toStringArray(body.technicalMembers),
      scheduled_at: scheduledAt,
      assigned_rep: str(body.assignedRep) || existing.assigned_rep || existing.created_by,
      demo_objective: str(body.demoObjective),
      notes: str(body.notes)
    };
    if (restart) {
      patch.status = 'pending_technical';
      patch.technical_approval = { decision: '', availability: '', remarks: '', expected_arrival_time: '', decided_by: '', decided_at: '' };
      patch.manager_approval = { decision: '', remarks: '', reassigned_engineer: '', decided_by: '', decided_at: '' };
    }

    const updated = await demoScheduleStore.update(id, patch, previousStatus);
    if (!updated) return NextResponse.json({ error: 'This demo was just updated by someone else — refresh and try again.' }, { status: 409 });

    if (restart && person) {
      await notifyUsers([person.username], {
        title: wasApproved ? 'Demo request changed — approve again' : 'Demo request updated — needs your confirmation',
        body: `${clientName}${patch.company ? ` (${patch.company})` : ''} — scheduled ${new Date(scheduledAt).toLocaleString('en-IN')}`,
        type: 'demo_technical_confirmation',
        entityType: 'demo',
        entityId: id
      });
      void sendDemoLifecycleEmail({ name: person.name, email: person.email, event: 'technical_confirmation', clientName, company: patch.company || '', scheduledAt });
    }
    // The manager who had already approved learns it is coming back.
    const approver = existing.manager_approval?.decided_by;
    if (wasApproved && approver && approver !== viewer.username) {
      await notifyUsers([approver], {
        title: 'Approved demo was changed — will come back to you',
        body: `${clientName} — the sales person edited the request, so it restarts at technical approval.`,
        type: 'demo_revised',
        entityType: 'demo',
        entityId: id
      });
    }

    const label = wasApproved ? 'Demo request edited — approvals reset, sent for technical approval again' : 'Demo request edited';
    if (existing.project_id) await appendProjectTimeline(existing.project_id, { by: viewer.username, stage: 'demo', label });
    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'demo',
      entityId: id,
      action: label,
      previousStatus,
      newStatus: updated.status,
      remarks: '',
      ip: getClientIp(request)
    });

    return NextResponse.json(updated);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
