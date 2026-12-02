import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { marketingRequestStore } from '@/lib/marketingRequestStore';
import { isMarketingManager } from '@/lib/permissions';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { apiErrorResponse } from '@/lib/apiError';
import { notifyUsers } from '@/lib/notificationStore';
import { findUserByUsername } from '@/lib/userStore';
import { MarketingDeadlineProposal, MarketingRequestRecord } from '@/lib/types';

// The request's deadline (needed_by_date) and Marketing's counter-proposal.
//
//   action 'set'     — the REQUESTER changes their own deadline. Clears any
//                      pending proposal (they have just answered it).
//   action 'propose' — the assigned MARKETING person (or the Marketing
//                      manager) proposes a new date with a reason. One
//                      pending proposal at a time; a new one replaces it.
//   action 'accept'  — the requester accepts the proposal: the deadline
//                      becomes the proposed date.
//   action 'decline' — the requester keeps their own date.
//
// Separate from the committed delivery `timeline` (set-timeline), which stays
// permanently locked once set — this never touches it.

const CLOSED = new Set(['completed', 'rejected', 'cancelled']);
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
  const action = typeof body?.action === 'string' ? body.action : '';
  const date = typeof body?.date === 'string' ? body.date.trim() : '';
  const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 1000) : '';

  if (!['set', 'propose', 'accept', 'decline'].includes(action)) {
    return NextResponse.json({ error: 'Unknown deadline action' }, { status: 400 });
  }

  try {
    const records = await marketingRequestStore.list(viewer.username, true);
    const existing = records.find((r) => r.id === id);
    if (!existing) return NextResponse.json({ error: 'Marketing request not found' }, { status: 404 });
    if (CLOSED.has(existing.status)) {
      return NextResponse.json({ error: 'This request is closed — its deadline can no longer change' }, { status: 400 });
    }

    const isRequester = !!existing.created_by && existing.created_by === viewer.username;
    const isAssignedMarketing = !!existing.assigned_to && existing.assigned_to === viewer.username;
    const canPropose = isAssignedMarketing || (await isMarketingManager(viewer));
    const proposal = existing.deadline_proposal;
    const viewerName = (await findUserByUsername(viewer.username))?.name || viewer.username;

    let patch: Partial<MarketingRequestRecord>;
    let auditAction: string;
    let notify: { to: string[]; title: string; body: string } | null = null;

    if (action === 'set') {
      if (!isRequester) return NextResponse.json({ error: 'Only the person who raised this request can change its deadline' }, { status: 403 });
      if (!DATE_RE.test(date)) return NextResponse.json({ error: 'Choose a valid deadline date' }, { status: 400 });
      if (date < istToday()) return NextResponse.json({ error: 'The deadline cannot be in the past' }, { status: 400 });
      patch = { needed_by_date: date, deadline_proposal: null };
      auditAction = `Deadline changed by requester: ${existing.needed_by_date ? fmt(existing.needed_by_date) : 'none'} → ${fmt(date)}`;
      notify = {
        to: [existing.assigned_to],
        title: `Deadline changed: ${existing.title}`,
        body: `${viewerName} changed the deadline to ${fmt(date)}.${reason ? ` Reason: ${reason}` : ''}`
      };
    } else if (action === 'propose') {
      if (!canPropose) return NextResponse.json({ error: 'Only the assigned marketing person or the Marketing manager can propose a new deadline' }, { status: 403 });
      if (!DATE_RE.test(date)) return NextResponse.json({ error: 'Choose a valid date' }, { status: 400 });
      if (date < istToday()) return NextResponse.json({ error: 'The proposed date cannot be in the past' }, { status: 400 });
      if (date === existing.needed_by_date) return NextResponse.json({ error: 'That is already the deadline' }, { status: 400 });
      if (!reason) return NextResponse.json({ error: 'Add a short reason so the requester knows why' }, { status: 400 });
      const next: MarketingDeadlineProposal = { date, reason, by: viewer.username, byName: viewerName, at: new Date().toISOString() };
      patch = { deadline_proposal: next };
      auditAction = `New deadline proposed by marketing: ${fmt(date)}`;
      notify = {
        to: [existing.created_by],
        title: `New deadline proposed: ${existing.title}`,
        body: `${viewerName} proposes ${fmt(date)}${existing.needed_by_date ? ` (current: ${fmt(existing.needed_by_date)})` : ''}. Reason: ${reason}. Open the request to accept or keep your date.`
      };
    } else {
      if (!isRequester) return NextResponse.json({ error: 'Only the person who raised this request can answer the proposal' }, { status: 403 });
      if (!proposal) return NextResponse.json({ error: 'There is no pending deadline proposal' }, { status: 400 });
      const accepted = action === 'accept';
      patch = accepted ? { needed_by_date: proposal.date, deadline_proposal: null } : { deadline_proposal: null };
      auditAction = accepted ? `Requester accepted proposed deadline: ${fmt(proposal.date)}` : `Requester kept their deadline (declined ${fmt(proposal.date)})`;
      notify = {
        to: [proposal.by],
        title: `${accepted ? 'Deadline accepted' : 'Deadline proposal declined'}: ${existing.title}`,
        body: accepted
          ? `${viewerName} accepted ${fmt(proposal.date)} as the new deadline.`
          : `${viewerName} kept the deadline at ${existing.needed_by_date ? fmt(existing.needed_by_date) : 'the original date'}.${reason ? ` Note: ${reason}` : ''}`
      };
    }

    const updated = await marketingRequestStore.update(id, { ...patch, updated_at: new Date().toISOString() });

    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'marketing_request',
      entityId: id,
      action: auditAction,
      previousStatus: existing.status,
      newStatus: existing.status,
      remarks: reason,
      ip: getClientIp(request)
    });

    if (notify) {
      const to = notify.to.filter((u) => u && u !== viewer.username);
      if (to.length) {
        await notifyUsers(to, { title: notify.title, body: notify.body, type: 'marketing_request_deadline', entityType: 'marketing_request', entityId: id });
      }
    }

    return NextResponse.json(updated);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
