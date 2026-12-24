import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { addTeamMember, listTeam, TeamError } from '@/lib/platform/team';
import { logPlatformAction } from '@/lib/platform/store';
import type { PlatformRole } from '@/lib/platform/session';
import { requireStepUp } from '@/lib/platform/stepUp';

export async function GET(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ team: await listTeam() });
}

export async function POST(request: NextRequest) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageTeam')) return NextResponse.json({ error: 'Only platform owners manage the team.' }, { status: 403 });
  const denied = requireStepUp(request, viewer);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  try {
    const created = await addTeamMember({ email: String(body?.email || ''), name: String(body?.name || ''), role: body?.role as PlatformRole });
    await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, action: 'Platform user added', details: { email: body?.email, role: body?.role }, ip: getClientIp(request) });
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof TeamError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
