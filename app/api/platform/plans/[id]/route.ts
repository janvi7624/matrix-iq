import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { getPlatformPlan, parsePlanInput, PlanInputError, savePlatformPlan } from '@/lib/platform/planStore';
import { getPricingRules } from '@/lib/platform/pricing';
import { yearlyListPrice } from '@/lib/platform/subscriptionPricing';
import { logPlatformAction } from '@/lib/platform/store';
import { listModules } from '@/lib/platform/entitlementStore';
import { recordPriceChange } from '@/lib/platform/subscriptionStore';

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'managePlans')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  const existing = await getPlatformPlan(id);
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const parsed = parsePlanInput((await request.json().catch(() => null)) ?? {}, false, new Set((await listModules()).map((m) => m.key)));
    // The yearly price is never typed: 12 months less the annual discount (Billing rules).
    const input = { ...parsed, id, priceYearly: yearlyListPrice(parsed.priceMonthly, (await getPricingRules()).rules.annualDiscountPct) };
    await savePlatformPlan(input, false);
    const after = await getPlatformPlan(id);
    // Organizations on this plan keep their locked prices (profile.priceLock) until they are renewed.
    await recordPriceChange('plan', id, existing, after, viewer.email);
    await logPlatformAction({
      actorId: viewer.id, actorEmail: viewer.email, action: 'Plan updated',
      details: {
        id,
        priceMonthly: { from: existing.price_monthly, to: input.priceMonthly },
        includedUsers: { from: existing.included_users, to: input.includedUsers },
        extraUserPrice: { from: existing.extra_user_price, to: input.extraUserPrice },
        modules: { from: existing.modules, to: input.modules }
      },
      ip: getClientIp(request)
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof PlanInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
