import { NextRequest, NextResponse } from 'next/server';
import { platformRoute } from '@/lib/platform/routeAuth';
import { getGstSettings, saveGstSettings } from '@/lib/platform/billing';
import { GstSettingsError, parseGstSettings } from '@/lib/platform/gst';
import { recordPriceChange } from '@/lib/platform/subscriptionStore';

// Seller GST details printed on every new invoice (Platform → Billing).
export async function GET(request: NextRequest) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json({ settings: await getGstSettings() });
}

export async function PUT(request: NextRequest) {
  const auth = await platformRoute(request, 'manageBilling');
  if (auth instanceof NextResponse) return auth;
  try {
    const settings = parseGstSettings(((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>);
    const before = await getGstSettings();
    await saveGstSettings(settings, auth.viewer.email);
    await recordPriceChange('gst', 'settings', { defaultRate: before.defaultRate, sellerGstin: before.sellerGstin, sellerStateCode: before.sellerStateCode }, { defaultRate: settings.defaultRate, sellerGstin: settings.sellerGstin, sellerStateCode: settings.sellerStateCode }, auth.viewer.email);
    await auth.audit('GST settings changed', null, { sellerGstin: settings.sellerGstin, sellerStateCode: settings.sellerStateCode, defaultRate: settings.defaultRate, sacCode: settings.sacCode });
    return NextResponse.json({ settings });
  } catch (error) {
    if (error instanceof GstSettingsError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
