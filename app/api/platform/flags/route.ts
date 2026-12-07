import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { logPlatformAction } from '@/lib/platform/store';
import { FLAG_DESCRIPTION_MAX, validateFlagKey } from '@/lib/platform/featureFlagRules';
import { createFeatureFlag, listFeatureFlags } from '@/lib/platform/featureFlags';

// Feature flags. GET: any platform user. POST (create): owner / admin, audited.
export async function GET(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ flags: await listFeatureFlags(), canManage: platformCan(viewer, 'manageFeatureFlags') });
}

export async function POST(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageFeatureFlags')) return NextResponse.json({ error: 'Only platform owners and admins can change feature flags.' }, { status: 403 });
  const body = await request.json().catch(() => null);
  const key = validateFlagKey(body?.key);
  if (!key.ok) return NextResponse.json({ error: key.error }, { status: 400 });
  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  if (description.length > FLAG_DESCRIPTION_MAX) return NextResponse.json({ error: `Description must be at most ${FLAG_DESCRIPTION_MAX} characters.` }, { status: 400 });
  const enabledDefault = body?.enabledDefault === true;
  try {
    const created = await createFeatureFlag({ key: key.key, description, enabledDefault }, viewer.email);
    if (!created) return NextResponse.json({ error: 'A flag with this key already exists.' }, { status: 409 });
    await logPlatformAction({
      actorId: viewer.id,
      actorEmail: viewer.email,
      action: 'Feature flag created',
      details: { key: key.key, enabledDefault },
      ip: getClientIp(request)
    });
    return NextResponse.json({ flags: await listFeatureFlags() }, { status: 201 });
  } catch (error) {
    console.error('[platform] create feature flag failed', error);
    return NextResponse.json({ error: 'Could not create the flag.' }, { status: 500 });
  }
}
