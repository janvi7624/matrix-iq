import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { APPROX_PRICE_REQUIRED_ERROR, parseRequiredApproxPrice, projectNameBriefError } from '@/lib/projectIntake';
import { leadStore, canWorkLead } from '@/lib/leadStore';
import { createProjectFromLead } from '@/lib/leadProjectAutomation';
import { resolveProjectLead } from '@/lib/projectLeadStore';
import { parseOpportunityType } from '@/lib/projectLeadOptions';
import { parseProjectDepartments } from '@/lib/projectDepartmentOptions';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';

// Links a captured lead into the sales pipeline as a Project — CRM was
// merged into Projects (section 23), so this is now the single "turn a lead
// into a tracked pipeline record" action, replacing the old "Convert to CRM
// Contact" flow (which created a separate, thinner CrmRecord). The actual
// field mapping lives in lib/leadProjectAutomation.ts, shared with the
// automatic-on-assignment path in app/api/leads/assign/route.ts — this
// button's own behavior (attributes to whoever clicks it, no confirmation
// step) is unchanged from before that file existed.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const { id } = await params;
    const records = await leadStore.list(viewer.username, true);
    const lead = records.find((r) => r.id === id);
    if (!lead) return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
    if (!(await canWorkLead(viewer.username, lead))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (lead.project_id) return NextResponse.json({ error: 'Already converted to a project' }, { status: 400 });
    // One way into the pipeline: a call that went well. Before this, assigning
    // a lead created a project by itself, so 600 expo cards became 600
    // projects that nobody had spoken to. Record the call first (that step
    // creates the project itself when the outcome is 'suitable').
    if (lead.call_outcome !== 'suitable') {
      return NextResponse.json({ error: 'Call this lead first and mark the outcome "suitable" — that converts it to a project.' }, { status: 400 });
    }

    // Every project needs a Project Lead / Mentor — this button creates the
    // project outright with no form, so the caller has to send one.
    const body = await request.json().catch(() => null);
    const projectLead = await resolveProjectLead(body?.projectLeadId);
    if (!projectLead) return NextResponse.json({ error: 'Project Lead / Mentor is required — pick one from the list' }, { status: 400 });
    const opportunityType = parseOpportunityType(body?.opportunityType);
    if (!opportunityType) return NextResponse.json({ error: 'Opportunity Type is required — Distribution or Project' }, { status: 400 });
    // Which department delivers the work — required, same as the Project Lead
    // and Opportunity Type above: this button creates a project outright.
    const departments = parseProjectDepartments(body?.departments);
    if (!departments.length) return NextResponse.json({ error: 'Department is required — AI, AV, Robotics, or a combination' }, { status: 400 });

    const nameBriefError = projectNameBriefError(body?.projectName, body?.projectBrief);
    if (nameBriefError) return NextResponse.json({ error: nameBriefError }, { status: 400 });
    const approxPrice = parseRequiredApproxPrice(body?.approxPrice);
    if (approxPrice === undefined) return NextResponse.json({ error: APPROX_PRICE_REQUIRED_ERROR }, { status: 400 });

    const result = await createProjectFromLead(lead, {
      attributeToUsername: viewer.username,
      autoCreated: false,
      projectLeadId: projectLead.id,
      opportunityType,
      departments,
      projectName: body.projectName,
      projectBrief: body.projectBrief,
      approxPrice
    });
    if (!result) return NextResponse.json({ error: 'Already converted to a project' }, { status: 400 });

    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'lead',
      entityId: id,
      action: `Converted to project ${result.project.id}`,
      previousStatus: '',
      newStatus: '',
      ip: getClientIp(request)
    });

    return NextResponse.json({ lead: result.lead, project: result.project });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
