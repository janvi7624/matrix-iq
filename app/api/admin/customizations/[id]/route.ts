import { NextRequest, NextResponse } from 'next/server';
import { customizationClient, ownCustomization } from '@/lib/customizationClient';
import { listEvents, listMilestones } from '@/lib/platform/customizationStore';
import { clientView } from '@/lib/platform/customizationRules';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await customizationClient(request);
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  const r = await ownCustomization(ctx, id);
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const [milestones, events] = await Promise.all([listMilestones(id), listEvents(id, true)]);
  return NextResponse.json({ request: clientView(r, milestones, events) });
}
