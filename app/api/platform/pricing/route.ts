import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { logPlatformAction } from '@/lib/platform/store';
import { getPricingModel, savePricingModel } from '@/lib/platform/pricing';
import { validatePricingModel } from '@/lib/platform/pricingShared';
import { recordPriceChange } from '@/lib/platform/subscriptionStore';

// The pricing model behind cost-based plan prices (Platform → Plans → Pricing model).
// GET: any platform user. PUT: whoever can manage plans; audited.
export async function GET(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const record = await getPricingModel();
  return NextResponse.json({ ...record, canEdit: platformCan(viewer, 'managePlans') });
}

export async function PUT(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'managePlans')) return NextResponse.json({ error: 'Only platform owners and admins can change pricing.' }, { status: 403 });
  const body = await request.json().catch(() => null);
  const result = validatePricingModel(body?.model ?? body);
  if (!result.ok) return NextResponse.json({ error: Object.values(result.errors)[0], errors: result.errors }, { status: 400 });
  try {
    const before = await getPricingModel();
    await savePricingModel(result.model, viewer.email);
    await recordPriceChange('pricing_model', 'model', before.model, result.model, viewer.email);
    await logPlatformAction({
      actorId: viewer.id,
      actorEmail: viewer.email,
      action: 'settings.pricing_model.update',
      details: { before: before.model, after: result.model },
      ip: getClientIp(request)
    });
    return NextResponse.json({ ...(await getPricingModel()), canEdit: true });
  } catch (error) {
    console.error('[platform] save pricing model failed', error);
    return NextResponse.json({ error: 'Could not save the pricing model.' }, { status: 500 });
  }
}
