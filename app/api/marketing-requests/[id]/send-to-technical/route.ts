import { isTopAdmin } from '@/lib/orgTopRole';
import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { marketingRequestStore } from '@/lib/marketingRequestStore';
import { isModuleActionAllowed } from '@/lib/permissions';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { notifyUsers } from '@/lib/notificationStore';
import { sendMarketingRequestLifecycleEmail } from '@/lib/email/notifications';
import { findUserById } from '@/lib/userStore';
import { MarketingRequestRecord } from '@/lib/types';
import { isTechnicalMarketingCategory } from '@/lib/marketingRequestHelpers';
import { resolveCategoryDepartmentManager } from '@/lib/marketingTechAutoAssign';
import { completionPatch, notifyRequesterCompleted } from '@/lib/marketingRequestCompletion';

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  try {
    const records = await marketingRequestStore.list(viewer.username, true);
    const existing = records.find((r) => r.id === id);
    if (!existing) return NextResponse.json({ error: 'Marketing request not found' }, { status: 404 });

    const isAssigned = existing.assigned_to === viewer.username;
    const isPrivilegedOrReviewer = viewer.isPrivileged || (await isModuleActionAllowed(viewer, 'marketing-requests', 'approve'));

    // If assigned to a specific marketing member: ONLY that member (or superadmin/manager) can prepare and send to Technical
    if (existing.assigned_to) {
      if (!isAssigned && !isPrivilegedOrReviewer && !isTopAdmin(viewer)) {
        return NextResponse.json(
          {
            error: `Forbidden — this request is assigned to ${existing.assigned_to_name || existing.assigned_to}. Only the assigned marketing member can prepare content and send to Technical.`
          },
          { status: 403 }
        );
      }
    } else {
      if (!isPrivilegedOrReviewer) {
        return NextResponse.json({ error: 'Forbidden — only Marketing team members can send requests to Technical' }, { status: 403 });
      }
    }

    // Must accept the assignment before doing any work on it — see
    // assign/route.ts and accept-assignment/decline-assignment.
    if (isAssigned && !isPrivilegedOrReviewer && existing.assignment_status === 'pending') {
      return NextResponse.json({ error: 'You must accept this assignment before you can act on it' }, { status: 403 });
    }

    const marketingPreparedContent = typeof body.marketingPreparedContent === 'string' ? body.marketingPreparedContent.trim() : existing.marketing_prepared_content || '';
    const marketingRemarks = typeof body.marketingRemarks === 'string' ? body.marketingRemarks.trim() : existing.marketing_remarks || '';
    const technicalInstructions = typeof body.technicalInstructions === 'string' ? body.technicalInstructions.trim() : existing.technical_instructions || '';
    const marketingAttachments = Array.isArray(body.marketingAttachments) ? toStringArray(body.marketingAttachments) : existing.marketing_attachments || [];

    // The work itself must come with it: an uploaded file, a Drive/share
    // link (both live in marketing_attachments) or the written text.
    if (!marketingPreparedContent && marketingAttachments.length === 0) {
      return NextResponse.json(
        { error: 'Add your work first — upload a file, paste a Drive link, or write the text.' },
        { status: 400 }
      );
    }

    // A Festival banner / generic collateral ('Other' category) has no
    // technical spec to verify — skip the review step entirely and go
    // straight to 'technical_approved', which is what unlocks Final
    // Submission. Every actual product category still requires a reviewer.
    const needsTechnicalReview = isTechnicalMarketingCategory(existing.product_category);

    let technicalUser: Awaited<ReturnType<typeof findUserById>> = undefined;
    if (needsTechnicalReview) {
      // Explicit pick → already assigned → the category's department manager.
      const technicalMemberId =
        typeof body.technicalMemberId === 'string' && body.technicalMemberId.trim()
          ? body.technicalMemberId.trim()
          : existing.technical_member_id || (await resolveCategoryDepartmentManager(existing.product_category))?.id || '';

      if (!technicalMemberId) {
        return NextResponse.json(
          { error: 'Technical team member has not been selected yet by the Marketing Manager. Please ask Manager to assign a Technical verifier.' },
          { status: 400 }
        );
      }

      technicalUser = await findUserById(technicalMemberId);
      if (!technicalUser) {
        return NextResponse.json({ error: 'Selected Technical Team member not found' }, { status: 400 });
      }
    }

    // No technical check (non-technical category) → deliver right away.
    const deliveredNow = !needsTechnicalReview
      ? completionPatch({ ...existing, marketing_attachments: marketingAttachments, marketing_remarks: marketingRemarks })
      : {};
    const patch: Partial<MarketingRequestRecord> = {
      ...deliveredNow,
      status: needsTechnicalReview ? 'pending_technical_review' : 'completed',
      technical_member_id: technicalUser?.id || '',
      technical_member_username: technicalUser?.username || '',
      technical_member_name: technicalUser ? technicalUser.name || technicalUser.username : '',
      marketing_prepared_content: marketingPreparedContent,
      marketing_attachments: marketingAttachments,
      marketing_remarks: marketingRemarks,
      technical_instructions: technicalInstructions,
      // If unassigned in marketing, assign to the current marketing member
      assigned_to: existing.assigned_to || viewer.username,
      updated_at: new Date().toISOString()
    };

    const updated = await marketingRequestStore.update(id, patch);

    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'marketing_request',
      entityId: id,
      action: needsTechnicalReview
        ? `Marketing request sent to Technical (${technicalUser?.name || technicalUser?.username}) for verification`
        : `Marketing request completed and delivered to ${existing.created_by} — no technical review required (non-technical category)`,
      previousStatus: existing.status,
      newStatus: patch.status as string,
      remarks: marketingRemarks || technicalInstructions || (technicalUser ? `Assigned to ${technicalUser.username}` : ''),
      ip: getClientIp(request)
    });

    if (technicalUser?.username && technicalUser.username !== viewer.username) {
      await notifyUsers([technicalUser.username], {
        title: 'Marketing request awaiting technical verification',
        body: `${viewer.username} submitted "${existing.title}" for your technical review and verification.`,
        type: 'marketing_technical_review_assigned',
        entityType: 'marketing_request',
        entityId: id
      });
      if (technicalUser.email) {
        void sendMarketingRequestLifecycleEmail({
          name: technicalUser.name,
          email: technicalUser.email,
          event: 'technical_review_assigned',
          title: existing.title,
          detail: `Submitted by ${viewer.username}`
        });
      }
    }

    if (!needsTechnicalReview) await notifyRequesterCompleted(existing, viewer.username);

    return NextResponse.json(updated);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
