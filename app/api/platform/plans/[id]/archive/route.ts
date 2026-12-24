import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { getPlatformPlan, setPlatformPlanArchived } from '@/lib/platform/planStore';
import { logPlatformAction } from '@/lib/platform/store';

// Archive (or restore) a plan. Organizations already on it keep it.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'managePlans')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!(await getPlatformPlan(id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const archived = body.archived !== false;
  await setPlatformPlanArchived(id, archived);
  await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, action: archived ? 'Plan archived' : 'Plan restored', details: { id }, ip: getClientIp(request) });
  return NextResponse.json({ ok: true });
}
