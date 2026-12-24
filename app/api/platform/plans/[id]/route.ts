import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { getPlatformPlan, parsePlanInput, PlanInputError, savePlatformPlan } from '@/lib/platform/planStore';
import { logPlatformAction } from '@/lib/platform/store';
import { listModules } from '@/lib/platform/entitlementStore';

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'managePlans')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  const existing = await getPlatformPlan(id);
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const input = { ...parsePlanInput((await request.json().catch(() => null)) ?? {}, false, new Set((await listModules()).map((m) => m.key))), id };
    await savePlatformPlan(input, false);
    await logPlatformAction({
      actorId: viewer.id, actorEmail: viewer.email, action: 'Plan updated',
      details: { id, priceMonthly: { from: existing.price_monthly, to: input.priceMonthly }, modules: input.modules.length },
      ip: getClientIp(request)
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof PlanInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
