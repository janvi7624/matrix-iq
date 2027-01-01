import { NextRequest, NextResponse } from 'next/server';
import { platformRoute } from '@/lib/platform/routeAuth';
import { ModulePricingError } from '@/lib/platform/modulePricing';
import { loadModulePricing, saveModulePrices, savePricingConfig } from '@/lib/platform/modulePricingStore';

// Module-based pricing (Platform → Pricing). GET: any platform user.
// PUT { modules } saves module prices and states; PUT { settings,
// yearlyDiscountPct, gstRate } saves the other tabs. Owners and admins only;
// audited and kept in the price history. Existing subscriptions keep the
// prices they were agreed at.
export async function GET(request: NextRequest) {
  const auth = await platformRoute(request, 'viewOrganizations');
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json({ catalog: await loadModulePricing() });
}

export async function PUT(request: NextRequest) {
  const auth = await platformRoute(request, 'managePlans');
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Nothing to save.' }, { status: 400 });
  try {
    if (Array.isArray(body.modules)) {
      const change = await saveModulePrices(body.modules, auth.viewer.email);
      if (Object.keys(change.after).length) await auth.audit('Module prices changed', null, change);
    } else {
      const change = await savePricingConfig({ settings: body.settings, yearlyDiscountPct: body.yearlyDiscountPct, gstRate: body.gstRate }, auth.viewer.email);
      await auth.audit('Pricing settings changed', null, change);
    }
    return NextResponse.json({ catalog: await loadModulePricing() });
  } catch (error) {
    if (error instanceof ModulePricingError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
