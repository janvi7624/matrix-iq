import { NextRequest, NextResponse } from 'next/server';
import { customizationClient, ownCustomization } from '@/lib/customizationClient';
import { decideByClient, listEvents, listMilestones } from '@/lib/platform/customizationStore';
import { clientView, CustomizationInputError } from '@/lib/platform/customizationRules';
import { customizationDecisionNotice } from '@/lib/platform/notificationRules';
import { notifyPlatform } from '@/lib/platform/notifications';

// The client's decision: approve or decline a proposal; accept a delivery or
// ask for changes. { decision: 'approve' | 'reject', comment }.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await customizationClient(request);
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  const r = await ownCustomization(ctx, id);
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const decision = body.decision === 'approve' || body.decision === 'reject' ? body.decision : null;
  if (!decision) return NextResponse.json({ error: 'Approve or decline.' }, { status: 400 });
  const comment = typeof body.comment === 'string' ? body.comment.slice(0, 4000) : '';
  try {
    const updated = await decideByClient(id, ctx.orgId, decision, comment, ctx.actor);
    await ctx.audit(`Customization ${decision === 'approve' ? 'approved' : 'declined'} by organization`, { id, number: r.number, from: r.status, to: updated.status, comment });
    await notifyPlatform(customizationDecisionNotice(r, decision, ctx.actor.name, comment));
    const [milestones, events] = await Promise.all([listMilestones(id), listEvents(id, true)]);
    return NextResponse.json({ request: clientView(updated, milestones, events) });
  } catch (error) {
    if (error instanceof CustomizationInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
