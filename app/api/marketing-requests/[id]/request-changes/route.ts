import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { marketingRequestStore } from '@/lib/marketingRequestStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { notifyUsers } from '@/lib/notificationStore';
import { sendMarketingRequestLifecycleEmail } from '@/lib/email/notifications';
import { findUserByUsername, findUsersByUsernames } from '@/lib/userStore';
import { listMarketingRoster } from '@/lib/marketingRoster';
import { MarketingRequestComment, MarketingRequestRecord } from '@/lib/types';

// After delivery, the REQUESTER can say "this needs changes". The request
// goes back to Marketing (status → marketing_in_progress, same assignee),
// and what they asked for is kept as a comment on the request so it's on the
// record next to everything else. Optionally they can move the deadline in
// the same step. No other role can do this — Marketing's own internal rework
// is the separate 'reopen' action in [id]/status.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function istToday(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

function fmt(date: string): string {
  const [y, m, d] = date.split('-');
  return `${d}/${m}/${y}`;
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const body = await request.json().catch(() => null);
  const changes = typeof body?.changes === 'string' ? body.changes.trim().slice(0, 4000) : '';
  const newDeadline = typeof body?.newDeadline === 'string' ? body.newDeadline.trim() : '';
  if (!changes) return NextResponse.json({ error: 'Describe what needs to change' }, { status: 400 });
  if (newDeadline && (!DATE_RE.test(newDeadline) || newDeadline < istToday())) {
    return NextResponse.json({ error: 'The new deadline must be today or later' }, { status: 400 });
  }

  try {
    const records = await marketingRequestStore.list(viewer.username, true);
    const existing = records.find((r) => r.id === id);
    if (!existing) return NextResponse.json({ error: 'Marketing request not found' }, { status: 404 });
    if (existing.created_by !== viewer.username) {
      return NextResponse.json({ error: 'Only the person who raised this request can ask for changes to the delivery' }, { status: 403 });
    }
    if (existing.status !== 'completed') {
      return NextResponse.json({ error: 'Changes can be requested only after the request has been delivered' }, { status: 400 });
    }

    const comment: MarketingRequestComment = {
      id: `${Date.now()}`,
      at: new Date().toISOString(),
      by: viewer.username,
      text: `Changes requested after delivery: ${changes}${newDeadline ? `\nNew deadline: ${fmt(newDeadline)}` : ''}`
    };
    const patch: Partial<MarketingRequestRecord> = {
      status: 'marketing_in_progress',
      comments: [...existing.comments, comment],
      deadline_proposal: null,
      updated_at: new Date().toISOString()
    };
    if (newDeadline) patch.needed_by_date = newDeadline;

    const updated = await marketingRequestStore.update(id, patch);

    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'marketing_request',
      entityId: id,
      action: 'Requester asked for changes after delivery — sent back to Marketing',
      previousStatus: 'completed',
      newStatus: 'marketing_in_progress',
      remarks: changes,
      ip: getClientIp(request)
    });

    // The assigned marketing person; if nobody is assigned, the whole team.
    const targets = (existing.assigned_to ? [existing.assigned_to] : (await listMarketingRoster()).map((m) => m.username))
      .filter((u) => u && u !== viewer.username);
    if (targets.length) {
      const requesterName = (await findUserByUsername(viewer.username))?.name || viewer.username;
      await notifyUsers(targets, {
        title: `Changes requested: ${existing.title}`,
        body: `${requesterName} needs changes to the delivered work: ${changes}${newDeadline ? ` (new deadline ${fmt(newDeadline)})` : ''}`,
        type: 'marketing_request_changes_requested',
        entityType: 'marketing_request',
        entityId: id
      });
      const recipients = await findUsersByUsernames(targets);
      recipients.forEach((recipient) => {
        if (recipient.email) {
          void sendMarketingRequestLifecycleEmail({
            name: recipient.name,
            email: recipient.email,
            event: 'comment',
            title: existing.title,
            detail: `${requesterName} asked for changes after delivery: ${changes}`
          });
        }
      });
    }

    return NextResponse.json(updated);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
