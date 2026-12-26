import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { logPlatformAction } from '@/lib/platform/store';
import { getAddOns, saveAddOnCatalog, savePricingModel } from '@/lib/platform/pricing';
import { validateAddOnCatalog, validatePricingModel } from '@/lib/platform/pricingShared';
import { recordPriceChange } from '@/lib/platform/subscriptionStore';

// Add-ons sold on top of a plan (Platform → Plans → Add-ons): one per feature,
// plus ones made here. PUT saves the whole catalog, and — when sent — each
// feature's cost per employee into the pricing model. Audited.
export async function GET(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ ...(await getAddOns()), canEdit: platformCan(viewer, 'managePlans') });
}

export async function PUT(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'managePlans')) return NextResponse.json({ error: 'Only platform owners and admins can change add-ons.' }, { status: 403 });
  const body = await request.json().catch(() => null);
  const result = validateAddOnCatalog(body?.catalog);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  const before = await getAddOns();
  let model = before.model;
  if (body?.featureCosts && typeof body.featureCosts === 'object') {
    const checked = validatePricingModel({ ...before.model, featureCosts: body.featureCosts });
    if (!checked.ok) return NextResponse.json({ error: Object.values(checked.errors)[0] }, { status: 400 });
    model = checked.model;
  }
  try {
    await saveAddOnCatalog(result.catalog, viewer.email);
    if (model !== before.model) await savePricingModel(model, viewer.email);
    // Organizations keep the add-on prices they agreed to (profile.addOns) until renewed.
    await recordPriceChange('addon_catalog', 'catalog', { catalog: before.catalog, featureCosts: before.model.featureCosts }, { catalog: result.catalog, featureCosts: model.featureCosts }, viewer.email);
    await logPlatformAction({
      actorId: viewer.id,
      actorEmail: viewer.email,
      action: 'settings.add_ons.update',
      details: { before: { catalog: before.catalog, featureCosts: before.model.featureCosts }, after: { catalog: result.catalog, featureCosts: model.featureCosts } },
      ip: getClientIp(request)
    });
    return NextResponse.json({ ...(await getAddOns()), canEdit: true });
  } catch (error) {
    console.error('[platform] save add-ons failed', error);
    return NextResponse.json({ error: 'Could not save the add-ons.' }, { status: 500 });
  }
}
