import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { getPlatformPlan, listPlatformPlans, parsePlanInput, PlanInputError, savePlatformPlan } from '@/lib/platform/planStore';
import { recordPriceChange } from '@/lib/platform/subscriptionStore';
import { getPricingRules } from '@/lib/platform/pricing';
import { yearlyListPrice } from '@/lib/platform/subscriptionPricing';
import { logPlatformAction } from '@/lib/platform/store';
import { listModules } from '@/lib/platform/entitlementStore';

export async function GET(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ plans: await listPlatformPlans() });
}

export async function POST(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'managePlans')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  try {
    const parsed = parsePlanInput((await request.json().catch(() => null)) ?? {}, true, new Set((await listModules()).map((m) => m.key)));
    const input = { ...parsed, priceYearly: yearlyListPrice(parsed.priceMonthly, (await getPricingRules()).rules.annualDiscountPct) };
    await savePlatformPlan(input, true);
    await recordPriceChange('plan', input.id, null, await getPlatformPlan(input.id), viewer.email, 'Plan created.');
    await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, action: 'Plan created', details: { id: input.id, name: input.name }, ip: getClientIp(request) });
    return NextResponse.json({ ok: true, id: input.id }, { status: 201 });
  } catch (error) {
    if (error instanceof PlanInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
