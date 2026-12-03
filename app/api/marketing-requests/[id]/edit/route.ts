import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { marketingRequestStore } from '@/lib/marketingRequestStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { notifyUsers } from '@/lib/notificationStore';
import { listMarketingRoster } from '@/lib/marketingRoster';
import { findUserByUsername } from '@/lib/userStore';
import { MARKETING_REQUEST_TYPE_LABEL, parseRequestTypes, requestTypesOf } from '@/lib/marketingRequestHelpers';
import { MarketingRequestComment, MarketingRequestPriority, MarketingRequestRecord } from '@/lib/types';

// The REQUESTER edits what they asked for, after sending it and until it is
// delivered: title, description, more details, kinds of collateral, priority
// and reference files. Product category is NOT editable — it decides who does
// the technical review, so changing it would silently re-route the request;
// the deadline has its own flow ([id]/deadline). Once delivered, the requester
// uses [id]/request-changes instead. Every edit is recorded as a comment
// listing what changed, and Marketing is notified.

const VALID_PRIORITY: MarketingRequestPriority[] = ['low', 'medium', 'high', 'urgent'];
const LOCKED: string[] = ['completed', 'rejected', 'cancelled'];
const PRIORITY_LABEL: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' };

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 255) : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const additionalInfo = typeof body.additionalInfo === 'string' ? body.additionalInfo.trim() : '';
  if (!title || !description) return NextResponse.json({ error: 'Title and description are required' }, { status: 400 });
  const requestTypes = parseRequestTypes(body);
  const priority: MarketingRequestPriority = VALID_PRIORITY.includes(body.priority) ? body.priority : 'medium';
  const attachments = Array.isArray(body.attachments) ? body.attachments.filter((u: unknown): u is string => typeof u === 'string' && !!u.trim()) : [];

  try {
    const records = await marketingRequestStore.list(viewer.username, true);
    const existing = records.find((r) => r.id === id);
    if (!existing) return NextResponse.json({ error: 'Marketing request not found' }, { status: 404 });
    if (existing.created_by !== viewer.username) {
      return NextResponse.json({ error: 'Only the person who raised this request can edit it' }, { status: 403 });
    }
    if (LOCKED.includes(existing.status)) {
      return NextResponse.json({
        error: existing.status === 'completed'
          ? 'This request has been delivered — use "Request changes" instead'
          : 'This request is closed and can no longer be edited'
      }, { status: 400 });
    }

    // What actually changed, in words, for the comment + notification.
    const changed: string[] = [];
    if (title !== existing.title) changed.push('title');
    if (description !== (existing.description || '')) changed.push('description');
    if (additionalInfo !== (existing.additional_info || '')) changed.push('more details');
    const oldTypes = requestTypesOf(existing);
    if (oldTypes.join(',') !== requestTypes.join(',')) changed.push(`collateral (${requestTypes.map((t) => MARKETING_REQUEST_TYPE_LABEL[t]).join(', ')})`);
    if (priority !== existing.priority) changed.push(`priority (${PRIORITY_LABEL[existing.priority] || existing.priority} → ${PRIORITY_LABEL[priority]})`);
    const oldFiles = existing.attachments || [];
    const added = attachments.filter((u: string) => !oldFiles.includes(u)).length;
    const removed = oldFiles.filter((u) => !attachments.includes(u)).length;
    if (added) changed.push(`${added} file${added > 1 ? 's' : ''} added`);
    if (removed) changed.push(`${removed} file${removed > 1 ? 's' : ''} removed`);

    if (!changed.length) return NextResponse.json(existing);

    const summary = `Request edited by requester: ${changed.join(', ')}.`;
    const comment: MarketingRequestComment = { id: `${Date.now()}`, at: new Date().toISOString(), by: viewer.username, text: summary };
    const patch: Partial<MarketingRequestRecord> = {
      title,
      description,
      additional_info: additionalInfo,
      request_type: requestTypes[0],
      request_types: requestTypes,
      priority,
      attachments,
      comments: [...existing.comments, comment],
      updated_at: new Date().toISOString()
    };
    const updated = await marketingRequestStore.update(id, patch);

    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'marketing_request',
      entityId: id,
      action: 'Requester edited the request',
      previousStatus: existing.status,
      newStatus: existing.status,
      remarks: changed.join(', '),
      ip: getClientIp(request)
    });

    // Whoever is working on it: the assignee and the technical reviewer; if
    // nobody has picked it up yet, the whole Marketing team.
    const targets = new Set<string>();
    if (existing.assigned_to) targets.add(existing.assigned_to);
    else (await listMarketingRoster()).forEach((m) => targets.add(m.username));
    if (existing.technical_member_username && existing.status !== 'submitted') targets.add(existing.technical_member_username);
    targets.delete(viewer.username);
    if (targets.size) {
      const requesterName = (await findUserByUsername(viewer.username))?.name || viewer.username;
      await notifyUsers([...targets], {
        title: `Request updated: ${title}`,
        body: `${requesterName} edited the request — ${changed.join(', ')}.`,
        type: 'marketing_request_edited',
        entityType: 'marketing_request',
        entityId: id
      });
    }

    return NextResponse.json(updated);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
