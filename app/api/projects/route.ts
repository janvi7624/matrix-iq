import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { listLastRemarks, projectStore, ProjectListQuery } from '@/lib/projectStore';
import { apiErrorResponse } from '@/lib/apiError';
import { getListParam } from '@/lib/listParam';
import { ProjectPriority, ProjectRecord, ProjectStage, ProjectStatus, UserRecord } from '@/lib/types';
import { requestTechnicalPerson } from '@/lib/projectTechnicalRequest';
import { findSalesPersonCandidate, notifySalesPersonAssigned, SalesOwnerError } from '@/lib/projectSalesOwner';
import { isTechnicalRole } from '@/lib/technicalRoles';
import { canActOnBehalf } from '@/lib/quotationOnBehalfAccess';
import { parseProjectIntake, ProjectIntakeError, projectNameBriefError, PROJECT_BRIEF_MAX } from '@/lib/projectIntake';
import { resolveProjectLead } from '@/lib/projectLeadStore';
import { parseOpportunityType } from '@/lib/projectLeadOptions';
import { parseDepartmentAmounts, parseProjectDepartments, sumDepartmentAmounts } from '@/lib/projectDepartmentOptions';
import { parseDepartmentProducts } from '@/lib/projectDepartmentProducts';
import { getClientIp } from '@/lib/requestIp';
import { clientContactIssue } from '@/lib/clientContact';
import { notifyMentorApprovalNeeded } from '@/lib/projectMentorApprovalNotify';

const VALID_PRIORITY: ProjectPriority[] = ['low', 'medium', 'high'];

// '' (not given) is valid — only reject an actual out-of-range/non-integer
// value. Accepts a number OR a numeric string (the New Project form's plain
// <input type="number"> value round-trips as a string through JSON, same as
// every other form field on this page). Returns undefined for "invalid",
// '' for "blank/unset".
function parseClosingProbability(value: unknown): number | '' | undefined {
  if (value === '' || value === undefined || value === null) return '';
  const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isInteger(num) || num < 0 || num > 100) return undefined;
  return num;
}

// Approx. Project Price — mandatory on manual creation. Accepts a number or
// a numeric string (same `<input type="number">`-round-trips-as-string
// pattern as parseClosingProbability above); rejects anything non-numeric,
// zero, or negative. Never accepts a pre-formatted currency string (e.g.
// "₹12,50,000") — the UI formats for display only, the raw number is what's
// ever sent/stored.
function parseApproxPrice(value: unknown): number | undefined {
  const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN;
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return num;
}

// `page` is the opt-in signal for the filtered/paginated path, same
// convention as GET /api/leads — a caller that doesn't ask for a page gets
// the exact old behaviour (the full visible set, no params read), which is
// what every one of this route's other ten-odd callers (project pickers,
// id-to-label lookups) still wants. components/ProjectsView.tsx is the one
// caller sending `page` today; see lib/projectStore.ts's listFiltered for
// what each param does.
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const params = request.nextUrl.searchParams;

    if (params.has('page')) {
      const query: ProjectListQuery = {
        search: params.get('search') || undefined,
        stage: getListParam(params, 'stage') as ProjectStage[],
        status: getListParam(params, 'status') as ProjectStatus[],
        priority: getListParam(params, 'priority'),
        salesPerson: getListParam(params, 'salesPerson'),
        source: getListParam(params, 'source'),
        department: getListParam(params, 'department'),
        type: getListParam(params, 'type'),
        lead: getListParam(params, 'lead'),
        from: params.get('from') || undefined,
        to: params.get('to') || undefined,
        closingFrom: params.get('closingFrom') || undefined,
        closingTo: params.get('closingTo') || undefined,
        confirmation: getListParam(params, 'confirmation'),
        awaitingMine: params.get('awaitingMine') === '1',
        awaitingTeam: params.get('awaitingTeam') === '1',
        includeClosed: params.get('includeClosed') === '1',
        sortBy: (params.get('sort') as ProjectListQuery['sortBy']) || undefined,
        page: Number(params.get('page')) || 1,
        pageSize: Number(params.get('pageSize')) || 20
      };

      const { projects, total } = await projectStore.listFiltered(viewer.username, viewer.userId, query);
      // Same remarks merge as before, now scoped to this page's ~20 ids
      // instead of everything the viewer can see — see listLastRemarks's own
      // comment and lib/projectStore.ts's listFiltered for why that is what
      // actually shrinks the query.
      if (params.get('remarks') !== '1') return NextResponse.json({ projects, total });
      const lastRemarks = await listLastRemarks(projects.map((p) => p.id));
      return NextResponse.json({
        projects: projects.map((p) => {
          const last = lastRemarks[p.id];
          return last ? { ...p, last_remark: last.remark, last_remark_at: last.at, last_remark_by: last.by } : p;
        }),
        total
      });
    }

    // ?scope=on-behalf — the quotation picker asking for every project, so
    // someone who may prepare a quotation for another sales person can also
    // reach that person's deal. Gated by the SAME allowlist that unlocks the
    // Prepared By picker, so it grants nothing the viewer did not already
    // have there, and changes nobody else's list: any other caller, and any
    // viewer not on the allowlist, takes the normal scoped path.
    const records =
      params.get('scope') === 'on-behalf' && canActOnBehalf(viewer.username)
        ? await projectStore.listLightUnscoped()
        : await projectStore.listLight(viewer.username, viewer.isPrivileged);

    // The remarks merge is a SECOND query, and a DISTINCT ON across the whole
    // project_timeline_events table at that. Exactly one caller reads what it
    // produces — components/ProjectsView.tsx, for the "last remark" column.
    // The other eleven callers of this route use it as a project picker or to
    // label a project_id, and were paying for that scan on every mount.
    //
    // So it is opt-in. The shape does not change either way: toRecord()
    // already leaves last_remark empty for every bulk read, which is the
    // documented convention for a resolved display field (see its comment),
    // so a caller that does not ask gets exactly what it got before minus a
    // value it never looked at.
    if (params.get('remarks') !== '1') return NextResponse.json(records);

    const lastRemarks = await listLastRemarks(records.map((r) => r.id));
    return NextResponse.json(
      records.map((r) => {
        const last = lastRemarks[r.id];
        return last ? { ...r, last_remark: last.remark, last_remark_at: last.at, last_remark_by: last.by } : r;
      })
    );
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  // Technical staff (engineers included) may originate a Sales project when
  // needed, but always FOR a sales person — see the salesPersonId handling
  // below. Technical staff with a privileged role keep the privileged path.
  const isTechnicalCreator = !viewer.isPrivileged && isTechnicalRole(viewer.role);

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  const clientName = typeof body.clientName === 'string' ? body.clientName.trim() : '';
  const company = typeof body.company === 'string' ? body.company.trim() : '';
  if (!clientName && !company) {
    return NextResponse.json({ error: 'Client name or company is required' }, { status: 400 });
  }

  // At least one way to reach the client. Enforced here as well as in the
  // two forms that post here, so neither a stale client nor a hand-crafted
  // request can file a project nobody can follow up on.
  const contactIssue = clientContactIssue(body.phone, body.email);
  if (contactIssue) {
    return NextResponse.json({ error: contactIssue }, { status: 400 });
  }

  const source = typeof body.source === 'string' ? body.source.trim() : '';
  if (!source) {
    return NextResponse.json({ error: 'Source is required' }, { status: 400 });
  }

  // Closing % is no longer taken from the request. It is derived from the
  // stage on every read (lib/salesStageRules.ts), so a caller's figure
  // would be overwritten the moment the record was read back — and
  // accepting one was how a Cold Call deal came to claim 100%. Anything
  // sent under this key is ignored rather than rejected, so the existing
  // New Project form keeps working while the field is removed from it.

  const approxPrice = parseApproxPrice(body.approxPrice);
  if (approxPrice === undefined) {
    return NextResponse.json({ error: 'Approx. Project Price is required and must be a positive number' }, { status: 400 });
  }

  // Project Lead / Mentor — mandatory on every new project, and only ever one
  // of the fixed leads (lib/projectLeadOptions.ts). The dropdown is a
  // convenience; this is the actual rule, so a hand-crafted request can't name
  // anyone else or skip it.
  const projectLead = await resolveProjectLead(body.projectLeadId);
  if (!projectLead) {
    return NextResponse.json({ error: 'Project Lead / Mentor is required — pick one from the list' }, { status: 400 });
  }
  // Opportunity Type (Distribution / Project) — what the lead was defaulted
  // from on the form; required so every project says which kind of deal it is.
  const opportunityType = parseOpportunityType(body.opportunityType);
  if (!opportunityType) {
    return NextResponse.json({ error: 'Opportunity Type is required — Distribution or Project' }, { status: 400 });
  }
  // Delivery department — AI, AV or Robotics, exactly one
  // (lib/projectDepartmentOptions.ts). Required HERE, at creation, and
  // deliberately nowhere else: every project made from now on says which team
  // delivers it, while the ~133 that predate the field keep working untouched.
  // Editing one of those (PATCH) still accepts a blank, and
  // checkProjectCompleteness still does not flag it — otherwise the new rule
  // would reach backwards and mark most of the pipeline broken over something
  // nobody was ever asked for.
  const departments = parseProjectDepartments(body.departments);
  if (!departments.length) {
    return NextResponse.json({ error: 'Department is required — pick at least one of AI, AV or Robotics' }, { status: 400 });
  }
  // Per-department value split. Only meaningful across several departments —
  // a single-department project's share IS its approx_price, and storing it
  // twice just gives it a second place to go stale.
  const departmentAmounts = departments.length > 1 ? parseDepartmentAmounts(body.departmentAmounts, departments) : {};
  if (departments.length > 1 && departments.some((d) => !departmentAmounts[d])) {
    return NextResponse.json({ error: 'Enter an approx. value for each department on a multi-department project' }, { status: 400 });
  }
  // Products per department, from the Product Manager catalogue (+ Other text).
  const departmentProducts = parseDepartmentProducts(body.departmentProducts, departments);
  if (!departmentProducts.ok) return NextResponse.json({ error: departmentProducts.error }, { status: 400 });

  // Technical Person(s) — mandatory on every new project, unless the creator
  // IS the technical person (isTechnicalCreator, resolved below). Several
  // names may be picked at once; each goes through its own approval
  // (lib/projectTechnicalRequest.ts) so more than one can be pending at a
  // time, with the first one actually approved winning the assignment.
  const assignedTechnicalPersonIds: string[] = Array.isArray(body.assignedTechnicalPersonIds)
    ? Array.from(new Set(
        (body.assignedTechnicalPersonIds as unknown[])
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id) => id.trim())
      ))
    : [];
  if (!isTechnicalCreator && !assignedTechnicalPersonIds.length) {
    return NextResponse.json({ error: 'Technical Person is required — pick at least one' }, { status: 400 });
  }

  // State/city, project name, and the source-conditional referral and tender
  // blocks — see lib/projectIntake.ts.
  let intake;
  try {
    intake = parseProjectIntake(body, source);
    const nameBriefError = projectNameBriefError(body.projectName, body.projectBrief);
    if (nameBriefError) return NextResponse.json({ error: nameBriefError }, { status: 400 });
  } catch (error) {
    if (error instanceof ProjectIntakeError) return NextResponse.json({ error: error.message }, { status: 400 });
    return apiErrorResponse(error);
  }

  const now = new Date().toISOString();
  // Only a privileged role may attribute a project to someone else (e.g. an
  // Admin entering data on a sales rep's behalf) — otherwise created_by IS
  // the ownership/visibility key (see projectStore.list). This resolves the
  // sales person from an actual user id (the UI now offers a picker, not
  // free text) so a typo/case mismatch can never silently drop created_by
  // to null and make the project invisible to its own owner — previously
  // `salesPerson` was a free-text string matched case-sensitively against
  // usernames in projectStore.create(), and any mismatch (e.g. "Pankaj" vs
  // the real username "pankaj") resolved to a NULL owner with no error.
  //
  // A technical creator MUST name the sales person (an active Sales / GEM -
  // Sales member): the project is theirs — pipeline, KPIs, follow-ups — and a
  // project owned by technical staff would be invisible to the Sales side.
  //
  // Naming someone here makes them the project's OWNER, so the same
  // active-Sales-member rule applies no matter who is asking. A privileged
  // creator used to be exempt and could name ANY user id — which is how an
  // engineer ended up owning a sales project: the project left the Sales
  // pipeline for a queue its new owner doesn't work, and the sales person
  // who should have had it never saw it. Leaving the picker blank is still
  // fine for a privileged creator (the project stays theirs); only naming
  // someone else is gated.
  const requestedSalesPersonId = typeof body.salesPersonId === 'string' ? body.salesPersonId.trim() : '';
  let requestedSalesPersonUser: UserRecord | undefined;
  if (isTechnicalCreator || (viewer.isPrivileged && requestedSalesPersonId)) {
    try {
      requestedSalesPersonUser = await findSalesPersonCandidate(requestedSalesPersonId);
    } catch (error) {
      if (error instanceof SalesOwnerError) return NextResponse.json({ error: error.message }, { status: error.status });
      return apiErrorResponse(error);
    }
  }
  const salesPerson = requestedSalesPersonUser ? requestedSalesPersonUser.username : viewer.username;
  const record: ProjectRecord = {
    ...intake,
    id: `${Date.now()}`,
    created_at: now,
    created_by: salesPerson,
    client_name: clientName,
    company,
    contact_person: typeof body.contactPerson === 'string' ? body.contactPerson.trim() : '',
    alt_contact_phone: typeof body.altContactPhone === 'string' ? body.altContactPhone.trim() : '',
    phone: typeof body.phone === 'string' ? body.phone.trim() : '',
    email: typeof body.email === 'string' ? body.email.trim() : '',
    address: typeof body.address === 'string' ? body.address.trim() : '',
    sales_person: salesPerson,
    // Resolved from the real user record on read (projectStore.create()
    // re-fetches with the creator join) — not meaningful on this
    // not-yet-persisted input object.
    sales_person_name: '',
    source,
    status: 'active',
    stage: 'cold_call',
    closed_at: '',
    cold_call_responded: '',
    priority: VALID_PRIORITY.includes(body.priority) ? body.priority : 'medium',
    expected_closing_date: typeof body.expectedClosingDate === 'string' ? body.expectedClosingDate : '',
    next_follow_up_date: typeof body.nextFollowUpDate === 'string' ? body.nextFollowUpDate : '',
    remarks: typeof body.remarks === 'string' ? body.remarks.trim() : '',
    // Required at creation, same as project_name (projectNameBriefError above).
    project_brief: body.projectBrief.trim().slice(0, PROJECT_BRIEF_MAX),
    closing_probability_percent: '',
    // Closing % is derived on read from the stage, so these are the
    // starting state, not an estimate anybody typed.
    closing_percent_source: 'stage',
    legacy_closing_percent: '',
    closing_percent_override: '',
    closing_percent_override_reason: '',
    closing_percent_override_by: '',
    closing_percent_override_at: '',
    expected_po_date: '',
    confirmed_by_contact: '',
    lost_reason: '',
    quote_value: '',
    quotation_date: '',
    stage_entered_at: '',
    approx_price: approxPrice,
    notes: [],
    attachments: [],
    project_lead_id: projectLead.id,
    project_lead_name: projectLead.name,
    opportunity_type: opportunityType,
    // No stage is pre-marked as skippable; that is a per-project decision
    // taken later (e.g. Site Visit, when the demo turns out to be virtual).
    skipped_stages: [],
    departments,
    department_amounts: departmentAmounts,
    department_products: departmentProducts.value,
    // Never set on creation — see the technical-person request below.
    assigned_technical_person_id: '',
    assigned_technical_person_name: '',
    assigned_technical_people: [],
    tms_project_id: '',
    lead_confirmation_status: '',
    // The Project Lead / Mentor must approve before the project can be closed
    // (lib/projectMentorApproval.ts) — unless they are the one creating it.
    mentor_approval_status: projectLead.id === viewer.userId ? 'approved' : 'pending',
    mentor_approved_at: projectLead.id === viewer.userId ? now : '',
    // Partner Portal overlay — always blank here: these two paths create
    // DIRECT projects (manual entry, and Lead -> Project automation).
    // A partner submission is created by lib/partnerProjectStore.ts instead.
    partner_id: '',
    partner_submission_status: '',
    partner_reviewed_by: '',
    partner_reviewed_at: '',
    partner_review_remarks: '',
    partner_submitted_value: '',
    partner_expected_timeline: '',
    partner_name: '',
    partner_code: '',
    confirmed_by: '',
    confirmed_at: '',
    // `by` is the true originator even after ownership moves to a sales
    // person — lib/projectSalesOwner.ts reads it back.
    // "for <sales person>" goes in the label, not remarks — remarks surface
    // as the project's "Last Remark" on the dashboard.
    timeline: [{
      id: `${Date.now()}`, at: now, by: viewer.username, stage: 'created',
      label: requestedSalesPersonUser && requestedSalesPersonUser.username !== viewer.username ? `Project created for ${requestedSalesPersonUser.name}` : 'Project created',
      remarks: ''
    }],
    updated_at: now,
    last_remark: '',
    last_remark_at: '',
    last_remark_by: ''
  };

  try {
    let created = await projectStore.create(record);
    // Each technical person picked at creation goes through the same
    // approval as one picked later (lib/projectTechnicalRequest.ts): assigned
    // now only if this viewer may commit that person's time, otherwise
    // requested — several can end up pending at once. A technical creator is
    // the project's technical person themselves — that is also what keeps it
    // in their list once the sales person owns it.
    const technicalPersonIds = isTechnicalCreator ? [viewer.userId] : assignedTechnicalPersonIds;
    const failedTechnicalPersonIds: string[] = [];
    for (const technicalPersonId of technicalPersonIds) {
      try {
        const result = await requestTechnicalPerson(created, technicalPersonId, viewer, { note: '', neededBy: '' }, getClientIp(request));
        if (result.mode === 'assigned' && result.project) created = result.project;
      } catch (error) {
        // The Sales project above was already created either way.
        console.error(`[projects] Could not request technical person ${technicalPersonId} on new project ${created.id}:`, error instanceof Error ? error.message : error);
        failedTechnicalPersonIds.push(technicalPersonId);
      }
    }
    let warning = '';
    if (failedTechnicalPersonIds.length) {
      warning = isTechnicalCreator
        ? 'The project was created, but you could not be added as its technical person — ask an admin to add you.'
        : failedTechnicalPersonIds.length === technicalPersonIds.length
          ? 'The project was created, but no technical person could be added — add one from the project page.'
          : 'The project was created, but one or more technical people could not be added — add them from the project page.';
    }
    if (requestedSalesPersonUser) await notifySalesPersonAssigned(created, requestedSalesPersonUser, viewer);
    if (created.mentor_approval_status === 'pending') await notifyMentorApprovalNeeded(created, viewer.name || viewer.username);
    return NextResponse.json(warning ? { ...created, warning } : created, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
