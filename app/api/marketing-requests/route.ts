import { NextRequest, NextResponse } from 'next/server';
import { completionPatch, notifyRequesterCompleted } from '@/lib/marketingRequestCompletion';
import { getViewerContext } from '@/lib/viewerContext';
import { marketingRequestStore } from '@/lib/marketingRequestStore';
import { isMarketingManager, isModuleActionAllowed } from '@/lib/permissions';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { MarketingRequestRecord } from '@/lib/types';
import { parseMarketingRequestFields } from '@/lib/marketingRequestDraft';
import { notifyMarketingOfNewRequest, resolveNewRequestRouting } from '@/lib/marketingRequestSubmit';
import { DRAFT_STATUS, isDraftAdminRole, isDraftTransition, notifiesOnSave, resolveDraftTransition, shouldNotify, wantsDraft, withSuppressionRemark } from '@/lib/entryDraft';

async function canSeeAllRequests(viewer: { role: string; isPrivileged: boolean }): Promise<boolean> {
  if (viewer.isPrivileged) return true;
  return isModuleActionAllowed(viewer, 'marketing-requests', 'approve');
}

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const seesAll = await isMarketingManager(viewer);
    // The list page is the one place drafts appear: the viewer's own, or
    // every one for an admin (canSeeDraft). Nothing else ever reads them.
    const records = await marketingRequestStore.list(viewer.username, seesAll, {
      includeDrafts: isDraftAdminRole(viewer.role) ? 'all' : 'own'
    });

    // Technical approval now completes a request on the spot. Requests that
    // were approved under the old flow are still parked in
    // 'technical_approved' / 'marketing_final_review' waiting for a manual
    // delivery step that no longer exists — finish them here, delivering
    // what Marketing already submitted, so nobody has to complete them by hand.
    const parked = records.filter((r) => r.status === 'technical_approved' || r.status === 'marketing_final_review');
    if (parked.length) {
      for (const r of parked) {
        const updated = await marketingRequestStore.update(r.id, completionPatch(r));
        if (!updated) continue;
        Object.assign(r, updated);
        await logAudit({
          by: r.technical_reviewed_by || 'system',
          role: viewer.role,
          entityType: 'marketing_request',
          entityId: r.id,
          action: `Completed automatically after technical approval — delivered to ${r.created_by}`,
          previousStatus: 'technical_approved',
          newStatus: 'completed',
          remarks: 'Approved under the previous flow; delivered with the content and files Marketing submitted',
          ip: getClientIp(request)
        });
        await notifyRequesterCompleted(r, r.technical_reviewed_by || '');
      }
    }

    return NextResponse.json(records);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  // Save as draft (draft: true): stored with status 'draft', assigned to
  // nobody, notifies nobody, and is invisible to everyone but its author
  // (and admins) until submitted via [id]/draft. "Don't notify"
  // (notify: false) submits normally but skips this action's notifications.
  const transitionResult = resolveDraftTransition(null, wantsDraft(body));
  if (!transitionResult.ok) return NextResponse.json({ error: transitionResult.error }, { status: 400 });
  const { transition } = transitionResult;
  const isDraft = isDraftTransition(transition);
  const notify = shouldNotify(body);

  const parsed = parseMarketingRequestFields(body, { draft: isDraft });
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const f = parsed.fields;

  const routing = isDraft ? null : await resolveNewRequestRouting(f.productCategory);
  const ownerUsername = routing?.ownerUsername || '';

  const record: MarketingRequestRecord = {
    id: `${Date.now()}`,
    created_at: new Date().toISOString(),
    created_by: viewer.username,
    assigned_to: ownerUsername,
    assigned_to_id: routing?.ownerId || '',
    technical_member_id: routing?.autoTech?.id || '',
    technical_member_username: routing?.autoTech?.username || '',
    technical_member_name: routing?.autoTech?.name || routing?.autoTech?.username || '',
    updated_at: new Date().toISOString(),
    project_id: f.projectId,
    title: f.title,
    product_category: f.productCategory,
    request_type: f.requestTypes[0],
    request_types: f.requestTypes,
    description: f.description,
    additional_info: f.additionalInfo,
    priority: f.priority,
    needed_by_date: f.neededByDate,
    attachments: f.attachments,
    status: isDraft ? DRAFT_STATUS : 'submitted',
    marketing_prepared_content: '',
    marketing_attachments: [],
    marketing_remarks: '',
    technical_instructions: '',
    technical_review_decision: '',
    technical_remarks: '',
    technical_reviewed_at: '',
    technical_reviewed_by: '',
    final_submission_notes: '',
    final_submission_files: [],
    timeline: null,
    deadline_proposal: null,
    rejection_reason: '',
    completion_notes: '',
    delivered_files: [],
    assignment_status: ownerUsername ? 'pending' : '',
    assignment_decline_reason: '',
    comments: []
  };

  try {
    const created = await marketingRequestStore.create(record);
    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'marketing_request',
      entityId: created.id,
      action: isDraft ? 'Marketing request saved as draft' : 'Marketing request submitted',
      previousStatus: '',
      newStatus: isDraft ? DRAFT_STATUS : 'submitted',
      remarks: withSuppressionRemark(`${f.title || '(untitled)'} [Category: ${f.productCategory || '—'}]`, isDraft || notify, viewer.username),
      ip: getClientIp(request)
    });

    if (routing && notifiesOnSave(transition, notify)) {
      await notifyMarketingOfNewRequest(created, viewer.username, routing.marketingTeam);
    }

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
