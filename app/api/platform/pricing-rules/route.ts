import { NextRequest, NextResponse } from 'next/server';
import { platformRoute } from '@/lib/platform/routeAuth';
import { getPricingRules, savePricingRules } from '@/lib/platform/pricing';
import { validatePricingRules } from '@/lib/platform/subscriptionPricing';
import { recordPriceChange } from '@/lib/platform/subscriptionStore';
import { syncYearlyPrices } from '@/lib/platform/planStore';

// Billing rules (Platform → Plans → Billing rules): add-on employee multipliers
// and the annual discount. GET: any platform user. PUT: owners and admins;
// audited and kept in the price history. Organizations keep the rules locked
// with their prices until they are renewed.
export async function GET(request: NextRequest) {
  const auth = await platformRoute(request, 'viewOrganizations');
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json(await getPricingRules());
}

export async function PUT(request: NextRequest) {
  const auth = await platformRoute(request, 'managePlans');
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => null);
  const result = validatePricingRules(body?.rules ?? body);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  const before = await getPricingRules();
  await savePricingRules(result.rules, auth.viewer.email);
  // Yearly list prices follow the annual discount; locked organizations keep theirs.
  if (result.rules.annualDiscountPct !== before.rules.annualDiscountPct) await syncYearlyPrices(result.rules.annualDiscountPct);
  await recordPriceChange('pricing_rules', 'rules', before.rules, result.rules, auth.viewer.email);
  await auth.audit('settings.billing_rules.update', null, { before: before.rules, after: result.rules });
  return NextResponse.json(await getPricingRules());
}
