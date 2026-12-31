import { composeDemoAddress, demoAddressProblem } from '@/lib/demoAddress';
import { cleanDemoProductName } from '@/lib/domainProducts';
import { demoObjectiveProblem } from '@/lib/demoObjective';
import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { demoScheduleStore } from '@/lib/demoScheduleStore';
import { annotateApprovalSync } from '@/lib/demoApprovalSync';
import { appendProjectTimeline, findProjectById } from '@/lib/projectStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { DemoPriority, DemoProductLine, DemoScheduleRecord, DomainKey } from '@/lib/types';
import { findUserById } from '@/lib/userStore';
import { notifyUsers } from '@/lib/notificationStore';
import { sendDemoLifecycleEmail } from '@/lib/email/notifications';
import { isUserADepartmentManager } from '@/lib/departmentStore';
import { TMS_ROLE_KEYS } from '@/lib/tmsConstants';
import { DEMO_STAGES } from '@/lib/demoStages';

const VALID_DOMAINS: DomainKey[] = ['av', 'robotics', 'ai', 'si', 'visitiq'];
const VALID_PRIORITY: DemoPriority[] = ['low', 'medium', 'high'];

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

function toDomainArray(value: unknown): DomainKey[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is DomainKey => VALID_DOMAINS.includes(v));
}

function toProductLines(value: unknown): DemoProductLine[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is { product: unknown; quantity: unknown } => v && typeof v === 'object')
    // Tidy half-typed "Other" lines from the product/model picker; empty ones drop out below.
    .map((v) => ({ product: typeof v.product === 'string' ? cleanDemoProductName(v.product) : '', quantity: Math.max(1, Number(v.quantity) || 1) }))
    .filter((v) => v.product);
}

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    // Engineer (and Back Office) act on demo requests routed to them by the
    // approval pipeline (pending_technical / pending_backoffice, etc.), not
    // ones they personally created — own-scoping them like a plain "user"
    // would leave their entire review queue empty. The technical-approval /
    // manager-approval / DC action routes are already role-gated (not
    // ownership-gated), so widening visibility here doesn't grant any new
    // write capability, only lets them see what they could already act on.
    // TMS_ROLE_KEYS already includes 'engineer', so no separate check needed.
    //
    // Visibility (Demo Schedule list):
    //   - admin / superadmin / any department manager → every demo;
    //   - everyone else → only demos they are part of: raised it, are the
    //     assigned rep, the assigned technical person (who gives technical
    //     approval) or one of the attending technical members;
    //   - Back Office additionally sees on-site demos once they reach its
    //     stage (DC → dispatch → return), since it handles every one of those.
    const seesAll = viewer.isPrivileged || (await isUserADepartmentManager(viewer.username));
    const all = await demoScheduleStore.list(viewer.username, true);
    if (seesAll) return NextResponse.json(await annotateApprovalSync(all));

    const me = await findUserById(viewer.userId);
    const myName = (me?.name || '').trim().toLowerCase();
    const same = (v: string | undefined) => !!v && (v === viewer.username || (!!myName && v.trim().toLowerCase() === myName));
    const backOfficeStageFrom = DEMO_STAGES.findIndex((s) => s.key === 'pending_backoffice');
    const isBackOffice = viewer.role === 'backoffice';

    const mine = all.filter(
      (d) =>
        d.created_by === viewer.username ||
        same(d.assigned_rep) ||
        d.assigned_technical_person_id === viewer.userId ||
        same(d.assigned_technical_person) ||
        (d.technical_members || []).some((m) => same(m)) ||
        (isBackOffice && d.mode !== 'virtual' && DEMO_STAGES.findIndex((s) => s.key === d.status) >= backOfficeStageFrom && backOfficeStageFrom >= 0)
    );
    return NextResponse.json(await annotateApprovalSync(mine));
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  // TMS accounts (technical-manager/team-lead/engineer/technician) can see
  // the demo queue (canSeeQueue above) but not submit new requests — that
  // stays a Sales-side action, same as before TMS gained visibility here.
  if ((TMS_ROLE_KEYS as readonly string[]).includes(viewer.role)) {
    return NextResponse.json({ error: 'Forbidden — view only for the Technical team' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  const clientName = typeof body.clientName === 'string' ? body.clientName.trim() : '';
  const scheduledAt = typeof body.scheduledAt === 'string' ? body.scheduledAt : '';
  const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
  if (!clientName || !scheduledAt || !projectId) {
    return NextResponse.json({ error: 'Project, client name, and scheduled date/time are required' }, { status: 400 });
  }

  const project = await findProjectById(projectId);
  if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 });
  if (!viewer.isPrivileged && project.created_by !== viewer.username) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const productDomains = toDomainArray(body.productDomains);
  // Sales can "Save as Draft" (submit: false) or send it straight into the
  // approval pipeline (submit: true, the default).
  const status = body.submit === false ? 'draft' : 'pending_technical';

  // The picker now submits a real user id — resolve it to the person's
  // account and dual-write both the FK (routing/notifications/dashboard
  // matching) and the display name string (back-compat with anything that
  // still reads assigned_technical_person as plain text, e.g. PDFs). Falls
  // back to the legacy free-text field if a caller ever omits the id.
  const assignedTechnicalPersonId = typeof body.assignedTechnicalPersonId === 'string' ? body.assignedTechnicalPersonId.trim() : '';
  const assignedPerson = assignedTechnicalPersonId ? await findUserById(assignedTechnicalPersonId) : undefined;
  // Submitting with nobody assigned left the request at "Pending Technical
  // Approval" with no one to approve it and no one notified — it just sat
  // there. A draft may still be saved without one; submitting needs one.
  if (status === 'pending_technical' && !assignedPerson) {
    return NextResponse.json({ error: 'Choose the technical person before submitting — they are the one who approves this demo.' }, { status: 400 });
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
  if (status === 'pending_technical') {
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
  const assignedTechnicalPersonName = assignedPerson ? assignedPerson.name : typeof body.assignedTechnicalPerson === 'string' ? body.assignedTechnicalPerson.trim() : '';

  const record: DemoScheduleRecord = {
    id: `${Date.now()}`,
    created_at: new Date().toISOString(),
    created_by: viewer.username,
    project_id: projectId,
    quotation_id: typeof body.quotationId === 'string' ? body.quotationId.trim() : '',
    client_name: clientName,
    company: typeof body.company === 'string' ? body.company.trim() : '',
    location: hasAddressParts ? composeDemoAddress(addressParts) : typeof body.location === 'string' ? body.location.trim() : '',
    // Anything but an explicit 'virtual' stays onsite — the mode decides
    // whether this request ever reaches Back Office, so it is never guessed.
    mode: body.mode === 'virtual' ? 'virtual' : 'onsite',
    product_domains: productDomains,
    products_demonstrated: [],
    products_required: toProductLines(body.productsRequired),
    priority: VALID_PRIORITY.includes(body.priority) ? body.priority : 'medium',
    assigned_technical_person: assignedTechnicalPersonName,
    assigned_technical_person_id: assignedPerson ? assignedPerson.id : '',
    technical_members: toStringArray(body.technicalMembers),
    scheduled_at: scheduledAt,
    assigned_rep: typeof body.assignedRep === 'string' && body.assignedRep.trim() ? body.assignedRep.trim() : viewer.username,
    status,
    technical_approval: { decision: '', availability: '', remarks: '', expected_arrival_time: '', decided_by: '', decided_at: '' },
    manager_approval: { decision: '', remarks: '', reassigned_engineer: '', decided_by: '', decided_at: '' },
    notes: typeof body.notes === 'string' ? body.notes.trim() : '',
    demo_objective: typeof body.demoObjective === 'string' ? body.demoObjective.trim() : '',
    outcome: '',
    customer_rating: 0,
    key_queries: '',
    technical_challenges: '',
    unanswered_queries: '',
    suggested_next_action: '',
    next_follow_up_date: '',
    attachments: []
  };

  try {
    const created = await demoScheduleStore.create(record);
    await appendProjectTimeline(projectId, { by: viewer.username, stage: 'demo', label: `Demo requested for ${new Date(scheduledAt).toLocaleString('en-IN')}` }, 'demo');

    if (assignedPerson && status === 'pending_technical') {
      await notifyUsers([assignedPerson.username], {
        title: 'New demo request needs your confirmation',
        body: `${clientName}${record.company ? ` (${record.company})` : ''} — scheduled ${new Date(scheduledAt).toLocaleString('en-IN')}`,
        type: 'demo_technical_confirmation',
        entityType: 'demo',
        entityId: created.id
      });
      void sendDemoLifecycleEmail({
        name: assignedPerson.name,
        email: assignedPerson.email,
        event: 'technical_confirmation',
        clientName,
        company: record.company,
        scheduledAt
      });
    }

    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'demo',
      entityId: created.id,
      action: status === 'draft' ? 'Saved demo request as draft' : 'Created demo request',
      previousStatus: '',
      newStatus: status,
      remarks: '',
      ip: getClientIp(request)
    });
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
