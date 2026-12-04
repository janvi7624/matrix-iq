import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { marketingRequestStore } from '@/lib/marketingRequestStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { MarketingRequestRecord } from '@/lib/types';
import { parseMarketingRequestFields } from '@/lib/marketingRequestDraft';
import { notifyMarketingOfNewRequest, resolveNewRequestRouting } from '@/lib/marketingRequestSubmit';
import { DRAFT_STATUS, notifiesOnSave, resolveDraftTransition, shouldNotify, wantsDraft, withSuppressionRemark } from '@/lib/entryDraft';

// A saved DRAFT marketing request: save it again (`draft: true`) or submit it
// (`draft: false`). Submitting runs the full validation, routes the request
// exactly like a fresh submission (owner / whole Marketing team, the
// category's technical verifier) and THEN notifies them — unless "Don't
// notify" (`notify: false`) was ticked. Only the author may do either; a
// request that is already submitted is edited via [id]/edit instead.
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  try {
    const existing = await marketingRequestStore.findById(id);
    // Someone else's draft is reported as missing, not forbidden — its
    // existence is nobody else's business until it is submitted.
    if (!existing || (existing.status === DRAFT_STATUS && existing.created_by !== viewer.username)) {
      return NextResponse.json({ error: 'Marketing request not found' }, { status: 404 });
    }
    if (existing.created_by !== viewer.username) {
      return NextResponse.json({ error: 'Only the person who raised this request can edit it' }, { status: 403 });
    }

    const transitionResult = resolveDraftTransition({ isDraft: existing.status === DRAFT_STATUS }, wantsDraft(body));
    if (!transitionResult.ok) return NextResponse.json({ error: transitionResult.error }, { status: 400 });
    const { transition } = transitionResult;
    if (transition === 'edit') {
      return NextResponse.json({ error: 'This request has already been submitted — edit it from the request instead' }, { status: 400 });
    }
    const submitting = transition === 'submit_draft';
    const notify = shouldNotify(body);

    const parsed = parseMarketingRequestFields(body, { draft: !submitting });
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const f = parsed.fields;

    const patch: Partial<MarketingRequestRecord> = {
      title: f.title,
      description: f.description,
      additional_info: f.additionalInfo,
      product_category: f.productCategory,
      request_type: f.requestTypes[0],
      request_types: f.requestTypes,
      priority: f.priority,
      needed_by_date: f.neededByDate,
      project_id: f.projectId,
      attachments: f.attachments,
      updated_at: new Date().toISOString()
    };

    let routing: Awaited<ReturnType<typeof resolveNewRequestRouting>> | null = null;
    if (submitting) {
      routing = await resolveNewRequestRouting(f.productCategory);
      patch.status = 'submitted';
      patch.assigned_to_id = routing.ownerId;
      patch.assignment_status = routing.ownerUsername ? 'pending' : '';
      patch.technical_member_id = routing.autoTech?.id || '';
      patch.technical_member_name = routing.autoTech?.name || routing.autoTech?.username || '';
    }

    // Guarded on status so two quick Submit clicks can't both route and
    // notify — the second finds the request no longer a draft.
    const result = await marketingRequestStore.updateGuarded(id, 'status', DRAFT_STATUS, patch);
    if (!result.ok) return NextResponse.json({ error: 'This draft has already been submitted' }, { status: 409 });
    let updated = result.record;
    // updateGuarded writes FIELDS only; the technical verifier lives on its
    // own columns, which update() knows how to set.
    if (submitting && patch.technical_member_id) {
      updated = (await marketingRequestStore.update(id, {
        technical_member_id: patch.technical_member_id,
        technical_member_name: patch.technical_member_name
      })) || updated;
    }

    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'marketing_request',
      entityId: id,
      action: submitting ? 'Marketing request submitted (from draft)' : 'Marketing request draft updated',
      previousStatus: DRAFT_STATUS,
      newStatus: submitting ? 'submitted' : DRAFT_STATUS,
      remarks: withSuppressionRemark(`${f.title || '(untitled)'} [Category: ${f.productCategory || '—'}]`, !submitting || notify, viewer.username),
      ip: getClientIp(request)
    });

    if (routing && notifiesOnSave(transition, notify)) {
      await notifyMarketingOfNewRequest(updated, viewer.username, routing.marketingTeam);
    }

    return NextResponse.json(updated);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
