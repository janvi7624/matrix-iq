import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { duplicatePlatformPlan, PlanInputError } from '@/lib/platform/planStore';
import { logPlatformAction } from '@/lib/platform/store';

// Copies a plan under a new id; the copy starts retired and hidden (lib/platform/planStore.ts).
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'managePlans')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const newId = typeof body.id === 'string' ? body.id : '';
  const newName = typeof body.name === 'string' ? body.name : '';
  try {
    await duplicatePlatformPlan(id, newId, newName);
  } catch (error) {
    if (error instanceof PlanInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, action: 'Plan duplicated', details: { from: id, id: newId.trim().toLowerCase(), name: newName }, ip: getClientIp(request) });
  return NextResponse.json({ ok: true, id: newId.trim().toLowerCase() }, { status: 201 });
}
