import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { leadStore, createOrMergeLead, LeadListQuery } from '@/lib/leadStore';
import { canAssignLeads } from '@/lib/permissions';
import { findHandoverRecipient, handOverCapturedLead } from '@/lib/leadHandover';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { DomainKey, LeadPriority, LeadSource } from '@/lib/types';
import { isLeadOrigin } from '@/lib/leadSources';
import { isAllowedLeadReference } from '@/lib/orgPeople';
import { getListParam } from '@/lib/listParam';

const VALID_DOMAINS: DomainKey[] = ['av', 'robotics', 'ai', 'si', 'visitiq'];
const VALID_PRIORITIES: LeadPriority[] = ['hot', 'warm', 'cool', ''];

// `page` is the opt-in signal for the filtered/paginated path — a caller
// that doesn't ask for a page (e.g. an older client, or any future one that
// genuinely needs the whole set) gets the exact old behaviour, full list, no
// params read. components/LeadsView.tsx is the one caller sending `page`
// today; see lib/leadStore.ts's listFiltered for what each param does.
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const params = request.nextUrl.searchParams;
    if (!params.has('page')) {
      const records = await leadStore.list(viewer.username, viewer.isPrivileged);
      return NextResponse.json(records);
    }

    const query: LeadListQuery = {
      search: params.get('search') || undefined,
      priority: getListParam(params, 'priority') as LeadPriority[],
      interest: getListParam(params, 'interest') as DomainKey[],
      source: getListParam(params, 'source') as LeadSource[],
      metaForm: getListParam(params, 'metaForm'),
      metaCampaign: getListParam(params, 'metaCampaign'),
      origin: params.get('origin') || undefined,
      callOutcome: getListParam(params, 'callOutcome'),
      unattendedOnly: params.get('unattended') === '1',
      aiBand: getListParam(params, 'aiBand'),
      assignee: getListParam(params, 'assignee'),
      sortBy: (params.get('sort') as LeadListQuery['sortBy']) || undefined,
      page: Number(params.get('page')) || 1,
      pageSize: Number(params.get('pageSize')) || 20
    } as LeadListQuery;

    const canAssign = await canAssignLeads(viewer);
    const result = await leadStore.listFiltered(viewer.username, viewer.userId, canAssign, query);
    return NextResponse.json(result);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const company = typeof body.company === 'string' ? body.company.trim() : '';
  if (!name && !company) {
    return NextResponse.json({ error: 'Name or company is required' }, { status: 400 });
  }

  // Mandatory, and checked here rather than only in the wizard: a lead with no
  // origin is invisible to every "how did InfoComm do" question the pipeline
  // exists to answer, and backfilling it later means guessing.
  const leadSource = typeof body.leadSource === 'string' ? body.leadSource.trim() : '';
  if (!isLeadOrigin(leadSource)) {
    return NextResponse.json({ error: 'Pick where this lead came from.' }, { status: 400 });
  }

  const mobile = typeof body.mobile === 'string' ? body.mobile.trim() : '';
  const altMobile = typeof body.altMobile === 'string' ? body.altMobile.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  const interests: DomainKey[] = Array.isArray(body.interests) ? body.interests.filter((d: unknown): d is DomainKey => VALID_DOMAINS.includes(d as DomainKey)) : [];
  const subInterests: string[] = Array.isArray(body.subInterests) ? body.subInterests.filter((s: unknown): s is string => typeof s === 'string') : [];
  const followUpActions: string[] = Array.isArray(body.followUpActions) ? body.followUpActions.filter((s: unknown): s is string => typeof s === 'string') : [];
  const priority: LeadPriority = VALID_PRIORITIES.includes(body.priority) ? body.priority : '';
  const designation = typeof body.designation === 'string' ? body.designation.trim() : '';
  const city = typeof body.city === 'string' ? body.city.trim() : '';
  const companyAddress = typeof body.companyAddress === 'string' ? body.companyAddress.trim() : '';
  // Optional — '' (no reference) is always valid; only a non-blank value
  // outside the fixed list is refused.
  const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
  if (reference && !(await isAllowedLeadReference(reference))) {
    return NextResponse.json({ error: 'That is not a recognised reference.' }, { status: 400 });
  }
  const cardImageUrl = typeof body.cardImageUrl === 'string' ? body.cardImageUrl : '';
  const budget = typeof body.budget === 'string' ? body.budget.trim() : '';
  // "Whose lead is this?" on the Confirm Details step — '' leaves the lead
  // unassigned, exactly as before.
  const handoverToId = typeof body.handoverToId === 'string' ? body.handoverToId.trim() : '';

  try {
    // Checked before anything is written, so a bad pick is refused outright
    // instead of saving the lead and then failing to route it.
    const recipient = handoverToId ? await findHandoverRecipient(handoverToId, viewer) : null;
    if (handoverToId && !recipient) {
      return NextResponse.json({ error: 'That person can’t receive leads. Pick someone else, or leave it Unassigned.' }, { status: 400 });
    }

    // Same mobile/email already scanned by anyone — merge into that lead
    // instead of creating a duplicate (spec: two reps scanning the same card
    // at an event must not fork into two records).
    const result = await createOrMergeLead(
      { name, mobile, altMobile, email, designation, company, city, companyAddress, reference, cardImageUrl, interests, subInterests, followUpActions, priority, budget, notes, source: cardImageUrl ? 'business_card' : 'manual', leadSource: leadSource },
      viewer.username
    );

    if (result.merged) {
      const before = result.duplicateBefore!;
      await logAudit({
        by: viewer.username,
        role: viewer.role,
        entityType: 'lead',
        entityId: before.id,
        action: `Lead re-scanned & merged (already captured by ${before.created_by}): ${result.record.name || result.record.company}`,
        previousStatus: before.priority || 'unrated',
        newStatus: result.record.priority || 'unrated',
        ip: getClientIp(request)
      });
    } else {
      await logAudit({
        by: viewer.username,
        role: viewer.role,
        entityType: 'lead',
        entityId: result.record.id,
        action: `Lead captured: ${result.record.name || result.record.company}`,
        previousStatus: '',
        newStatus: result.record.priority || 'unrated',
        ip: getClientIp(request)
      });
    }

    const handover = recipient ? await handOverCapturedLead(result.record, recipient, viewer, getClientIp(request)) : null;
    const record = handover ? handover.record : result.record;

    if (result.merged) {
      return NextResponse.json({ ...record, duplicate: true, duplicateCapturedBy: result.duplicateBefore!.created_by, handover: handover?.outcome }, { status: 200 });
    }
    return NextResponse.json({ ...record, handover: handover?.outcome }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
