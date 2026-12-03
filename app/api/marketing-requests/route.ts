import { NextRequest, NextResponse } from 'next/server';
import { parseRequestTypes } from '@/lib/marketingRequestHelpers';
import { resolveCategoryDepartmentManager } from '@/lib/marketingTechAutoAssign';
import { completionPatch, notifyRequesterCompleted } from '@/lib/marketingRequestCompletion';
import { getViewerContext } from '@/lib/viewerContext';
import { marketingRequestStore } from '@/lib/marketingRequestStore';
import { isMarketingManager, isModuleActionAllowed } from '@/lib/permissions';
import { listDepartmentManagers } from '@/lib/departmentStore';
import { getAppConfig } from '@/lib/appConfigStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { notifyUsers } from '@/lib/notificationStore';
import { sendMarketingRequestLifecycleEmail } from '@/lib/email/notifications';
import { findUserByUsername } from '@/lib/userStore';
import { listMarketingRoster } from '@/lib/marketingRoster';
import { MARKETING_PRODUCT_CATEGORIES, MarketingProductCategory, MarketingRequestPriority, MarketingRequestRecord, MarketingRequestType } from '@/lib/types';

const VALID_TYPES: MarketingRequestType[] = [
  'brochure_flyer', 'social_media', 'banner_standee', 'video_reel',
  'email_campaign', 'website_update', 'product_photography', 'event_collateral', 'other'
];
const VALID_PRIORITY: MarketingRequestPriority[] = ['low', 'medium', 'high', 'urgent'];

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

async function canSeeAllRequests(viewer: { role: string; isPrivileged: boolean }): Promise<boolean> {
  if (viewer.isPrivileged) return true;
  return isModuleActionAllowed(viewer, 'marketing-requests', 'approve');
}

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const seesAll = await isMarketingManager(viewer);
    const records = await marketingRequestStore.list(viewer.username, seesAll);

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

  const requestTypes = parseRequestTypes(body);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (!title || !description) {
    return NextResponse.json({ error: 'Title and description are required' }, { status: 400 });
  }

  const rawProductCategory = typeof body.productCategory === 'string' ? body.productCategory.trim() : '';
  const productCategory: MarketingProductCategory =
    rawProductCategory && (MARKETING_PRODUCT_CATEGORIES as readonly string[]).includes(rawProductCategory)
      ? rawProductCategory
      : rawProductCategory || 'Other';

  const additionalInfo = typeof body.additionalInfo === 'string' ? body.additionalInfo.trim() : '';

  // New tickets default-route to the configured Marketing Owner
  const appConfig = await getAppConfig();
  // With more than one Marketing member, a configured single owner would
  // funnel every request to one person. Broadcast to the whole team instead
  // and let whoever is free claim it; the owner only applies to a one-person team.
  const marketingTeam = await listMarketingRoster();
  const ownerUsername = marketingTeam.length > 1 ? '' : appConfig.marketingOwnerUsername || '';
  const ownerId = ownerUsername ? appConfig.marketingOwnerId || '' : '';

  // Technical verifier defaults to the category's department manager.
  const autoTech = await resolveCategoryDepartmentManager(productCategory);

  const record: MarketingRequestRecord = {
    id: `${Date.now()}`,
    created_at: new Date().toISOString(),
    created_by: viewer.username,
    assigned_to: ownerUsername,
    assigned_to_id: ownerId,
    technical_member_id: autoTech?.id || '',
    technical_member_username: autoTech?.username || '',
    technical_member_name: autoTech?.name || autoTech?.username || '',
    updated_at: new Date().toISOString(),
    project_id: typeof body.projectId === 'string' ? body.projectId.trim() : '',
    title,
    product_category: productCategory,
    request_type: requestTypes[0],
    request_types: requestTypes,
    description,
    additional_info: additionalInfo,
    priority: VALID_PRIORITY.includes(body.priority) ? body.priority : 'medium',
    needed_by_date: typeof body.neededByDate === 'string' ? body.neededByDate : '',
    attachments: toStringArray(body.attachments),
    status: 'submitted',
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
      action: 'Marketing request submitted',
      previousStatus: '',
      newStatus: 'submitted',
      remarks: `${title} [Category: ${productCategory}]`,
      ip: getClientIp(request)
    });

    if (created.assigned_to && created.assigned_to !== viewer.username) {
      // An explicit Marketing Owner is still honoured when configured —
      // single-owner notification, same as before.
      await notifyUsers([created.assigned_to], {
        title: 'New marketing request',
        body: `${viewer.username} submitted "${title}" (${productCategory})`,
        type: 'marketing_request_created',
        entityType: 'marketing_request',
        entityId: created.id
      });
      const owner = await findUserByUsername(created.assigned_to);
      if (owner?.email) {
        void sendMarketingRequestLifecycleEmail({
          name: owner.name,
          email: owner.email,
          event: 'created',
          title,
          detail: `Submitted by ${viewer.username} (${productCategory})`
        });
      }
    } else {
      // No single owner configured — every new request goes out to the
      // WHOLE Marketing team at once (e.g. both Divya and Shivam), so
      // whoever's free picks it up first instead of waiting for a manual
      // assignment. They can hand it to each other afterward (see
      // /api/marketing-requests/[id]/exchange).
      const targets = marketingTeam.filter((m) => m.username.toLowerCase() !== viewer.username.toLowerCase());
      if (targets.length) {
        await notifyUsers(targets.map((m) => m.username), {
          title: 'New marketing request',
          body: `${viewer.username} submitted "${title}" (${productCategory}) — first to claim it owns it.`,
          type: 'marketing_request_created',
          entityType: 'marketing_request',
          entityId: created.id
        });
        for (const member of targets) {
          const fullUser = await findUserByUsername(member.username);
          if (fullUser?.email) {
            void sendMarketingRequestLifecycleEmail({
              name: fullUser.name,
              email: fullUser.email,
              event: 'created',
              title,
              detail: `Submitted by ${viewer.username} (${productCategory})`
            });
          }
        }
      }
    }

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
