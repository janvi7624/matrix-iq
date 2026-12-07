import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer } from '@/lib/platform/viewer';
import { logPlatformAction } from '@/lib/platform/store';
import { canEditCostRates, canViewCosts } from '@/lib/platform/costs';
import { getCostRates, saveCostRates, validateCostRates } from '@/lib/platform/settings';

// Platform settings — today only the cost rates behind /platform/costs.
// GET: owner / admin / billing. PUT: owner / admin, every rate validated,
// the change audited.
export async function GET(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canViewCosts(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const record = await getCostRates();
  return NextResponse.json({ costRates: record.rates, updatedAt: record.updatedAt, updatedBy: record.updatedBy, canEdit: canEditCostRates(viewer.role) });
}

export async function PUT(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canEditCostRates(viewer.role)) return NextResponse.json({ error: 'Only platform owners and admins can change cost rates.' }, { status: 403 });
  const body = await request.json().catch(() => null);
  const result = validateCostRates(body?.costRates ?? body);
  if (!result.ok) return NextResponse.json({ error: Object.values(result.errors)[0], errors: result.errors }, { status: 400 });
  try {
    const before = await getCostRates();
    await saveCostRates(result.rates, viewer.email);
    await logPlatformAction({
      actorId: viewer.id,
      actorEmail: viewer.email,
      action: 'settings.cost_rates.update',
      details: { before: before.rates, after: result.rates },
      ip: getClientIp(request)
    });
    const saved = await getCostRates();
    return NextResponse.json({ costRates: saved.rates, updatedAt: saved.updatedAt, updatedBy: saved.updatedBy, canEdit: true });
  } catch (error) {
    console.error('[platform] save cost rates failed', error);
    return NextResponse.json({ error: 'Could not save the cost rates.' }, { status: 500 });
  }
}
