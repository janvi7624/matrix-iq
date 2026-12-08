import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer } from '@/lib/platform/viewer';
import { logPlatformAction } from '@/lib/platform/store';
import { canEditCostRates, canViewCosts } from '@/lib/platform/costs';
import { getCostRates, saveCostRates, validateCostRateRange, validateCostRates } from '@/lib/platform/settings';

// Platform settings — today only the cost rates behind /platform/costs.
// GET: owner / admin / billing. PUT: owner / admin, every rate validated,
// the change audited.
export async function GET(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canViewCosts(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const record = await getCostRates();
  return NextResponse.json({ costRates: record.rates, minCostRates: record.minRates, updatedAt: record.updatedAt, updatedBy: record.updatedBy, canEdit: canEditCostRates(viewer.role) });
}

export async function PUT(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canEditCostRates(viewer.role)) return NextResponse.json({ error: 'Only platform owners and admins can change cost rates.' }, { status: 403 });
  const body = await request.json().catch(() => null);
  // { costRates: { min, max } } — or, from older callers, one set used as both.
  const raw = body?.costRates ?? body;
  const range = raw && typeof raw === 'object' && 'min' in raw && 'max' in raw ? validateCostRateRange(raw) : null;
  let min, max;
  if (range) {
    if (!range.ok) return NextResponse.json({ error: Object.values(range.errors)[0], errors: range.errors }, { status: 400 });
    ({ min, max } = range);
  } else {
    const single = validateCostRates(raw);
    if (!single.ok) return NextResponse.json({ error: Object.values(single.errors)[0], errors: single.errors }, { status: 400 });
    min = max = single.rates;
  }
  try {
    const before = await getCostRates();
    await saveCostRates(max, viewer.email, min);
    await logPlatformAction({
      actorId: viewer.id,
      actorEmail: viewer.email,
      action: 'settings.cost_rates.update',
      details: { before: { min: before.minRates, max: before.rates }, after: { min, max } },
      ip: getClientIp(request)
    });
    const saved = await getCostRates();
    return NextResponse.json({ costRates: saved.rates, minCostRates: saved.minRates, updatedAt: saved.updatedAt, updatedBy: saved.updatedBy, canEdit: true });
  } catch (error) {
    console.error('[platform] save cost rates failed', error);
    return NextResponse.json({ error: 'Could not save the cost rates.' }, { status: 500 });
  }
}
