import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { logPlatformAction } from '@/lib/platform/store';
import { applyCostPricesToPlans, syncYearlyPrices } from '@/lib/platform/planStore';
import { getPricingModel, getPricingRules } from '@/lib/platform/pricing';
import { recordPriceChange } from '@/lib/platform/subscriptionStore';

// Sets every plan's prices to max cost + margin (Plans → "Set all plan prices from cost"). Audited.
export async function POST(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'managePlans')) return NextResponse.json({ error: 'Only platform owners and admins can change plan prices.' }, { status: 403 });
  try {
    const { model } = await getPricingModel();
    const changes = await applyCostPricesToPlans(model);
    await syncYearlyPrices((await getPricingRules()).rules.annualDiscountPct);
    for (const c of changes) await recordPriceChange('plan', c.id, c.before, c.after, viewer.email, 'Set from cost + margin.');
    await logPlatformAction({
      actorId: viewer.id,
      actorEmail: viewer.email,
      action: 'plans.prices_from_cost',
      details: { marginPct: model.marginPct, changes },
      ip: getClientIp(request)
    });
    return NextResponse.json({ changes });
  } catch (error) {
    console.error('[platform] apply cost prices failed', error);
    return NextResponse.json({ error: 'Could not update the plan prices.' }, { status: 500 });
  }
}
