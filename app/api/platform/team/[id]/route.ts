import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { isUuid } from '@/lib/db';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { resetTeamPassword, resetTeamTwoFactor, TeamError, updateTeamMember } from '@/lib/platform/team';
import { findPlatformUserById, logPlatformAction } from '@/lib/platform/store';
import type { PlatformRole } from '@/lib/platform/session';
import { requireStepUp } from '@/lib/platform/stepUp';

// { role } | { status } | { action: 'reset-password' | 'reset-2fa' }
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageTeam')) return NextResponse.json({ error: 'Only platform owners manage the team.' }, { status: 403 });
  const denied = requireStepUp(request, viewer);
  if (denied) return denied;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const target = await findPlatformUserById(id);
  if (!target) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  const ip = getClientIp(request);
  try {
    if (body?.action === 'reset-password') {
      const password = await resetTeamPassword(id);
      await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, action: 'Platform password reset', details: { email: target.email }, ip });
      return NextResponse.json({ password });
    }
    if (body?.action === 'reset-2fa') {
      await resetTeamTwoFactor(id);
      await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, action: 'Platform two-factor reset', details: { email: target.email }, ip });
      return NextResponse.json({ ok: true });
    }
    const change: { role?: PlatformRole; status?: 'active' | 'inactive' } = {};
    if (typeof body?.role === 'string') change.role = body.role as PlatformRole;
    if (body?.status === 'active' || body?.status === 'inactive') change.status = body.status;
    if (!change.role && !change.status) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 });
    await updateTeamMember(viewer.id, id, change);
    await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, action: 'Platform user updated', details: { email: target.email, ...change }, ip });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof TeamError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
