import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { isUuid } from '@/lib/db';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { findOrganization, logPlatformAction } from '@/lib/platform/store';
import { FLAG_DESCRIPTION_MAX, parseOverride, validateFlagKey } from '@/lib/platform/featureFlagRules';
import { deleteFeatureFlag, findFeatureFlag, listFeatureFlags, setFeatureFlagOverride, updateFeatureFlag } from '@/lib/platform/featureFlags';

type Ctx = { params: Promise<{ key: string }> };

// PATCH body, either:
//   { description?: string, enabledDefault?: boolean }  — edit the flag
//   { orgId: string, override: true | false | null }    — one org on / off / inherit
// DELETE removes the flag. Owner / admin; audited.
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageFeatureFlags')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const parsed = validateFlagKey((await params).key);
  if (!parsed.ok) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const flag = await findFeatureFlag(parsed.key);
  if (!flag) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Send the change as an object.' }, { status: 400 });
  const ip = getClientIp(request);
  try {
    if ('orgId' in body) {
      const orgId = typeof body.orgId === 'string' ? body.orgId : '';
      if (!isUuid(orgId)) return NextResponse.json({ error: 'Pick an organization.' }, { status: 400 });
      const override = parseOverride(body.override);
      if (override === undefined) return NextResponse.json({ error: 'Override must be on, off or inherit.' }, { status: 400 });
      const org = await findOrganization(orgId);
      if (!org) return NextResponse.json({ error: 'Organization not found.' }, { status: 400 });
      await setFeatureFlagOverride(flag.key, orgId, override, viewer.email);
      await logPlatformAction({
        actorId: viewer.id,
        actorEmail: viewer.email,
        organizationId: orgId,
        action: 'Feature flag override changed',
        details: { key: flag.key, before: flag.org_overrides[orgId] ?? 'inherit', after: override ?? 'inherit' },
        ip
      });
    } else {
      const changes: { description?: string; enabledDefault?: boolean } = {};
      if (body.description !== undefined) {
        if (typeof body.description !== 'string') return NextResponse.json({ error: 'Description must be text.' }, { status: 400 });
        const description = body.description.trim();
        if (description.length > FLAG_DESCRIPTION_MAX) return NextResponse.json({ error: `Description must be at most ${FLAG_DESCRIPTION_MAX} characters.` }, { status: 400 });
        changes.description = description;
      }
      if (body.enabledDefault !== undefined) {
        if (typeof body.enabledDefault !== 'boolean') return NextResponse.json({ error: 'Default must be on or off.' }, { status: 400 });
        changes.enabledDefault = body.enabledDefault;
      }
      if (Object.keys(changes).length === 0) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 });
      await updateFeatureFlag(flag.key, changes, viewer.email);
      await logPlatformAction({
        actorId: viewer.id,
        actorEmail: viewer.email,
        action: 'Feature flag updated',
        details: { key: flag.key, before: { description: flag.description, enabledDefault: flag.enabled_default }, after: changes },
        ip
      });
    }
    return NextResponse.json({ flags: await listFeatureFlags() });
  } catch (error) {
    console.error('[platform] update feature flag failed', error);
    return NextResponse.json({ error: 'Could not save the flag.' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageFeatureFlags')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const parsed = validateFlagKey((await params).key);
  if (!parsed.ok) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const flag = await findFeatureFlag(parsed.key);
  if (!flag) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    await deleteFeatureFlag(flag.key);
    await logPlatformAction({
      actorId: viewer.id,
      actorEmail: viewer.email,
      action: 'Feature flag deleted',
      details: { key: flag.key, enabledDefault: flag.enabled_default, overrides: flag.org_overrides },
      ip: getClientIp(request)
    });
    return NextResponse.json({ flags: await listFeatureFlags() });
  } catch (error) {
    console.error('[platform] delete feature flag failed', error);
    return NextResponse.json({ error: 'Could not delete the flag.' }, { status: 500 });
  }
}
