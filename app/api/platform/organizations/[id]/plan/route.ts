import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { isUuid } from '@/lib/db';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { findOrganization, logPlatformAction } from '@/lib/platform/store';
import { getPlatformPlan, setOrganizationPlan } from '@/lib/platform/planStore';

// Change an organization's plan, and optionally (re)start a trial of N days.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageOrganizations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const org = await findOrganization(id);
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  const planId = typeof body?.plan === 'string' ? body.plan : '';
  const plan = planId ? await getPlatformPlan(planId) : null;
  if (!plan) return NextResponse.json({ error: 'Pick an existing plan.' }, { status: 400 });
  const trialDays = body?.trialDays === undefined || body?.trialDays === '' || body?.trialDays === null ? null : Number(body.trialDays);
  if (trialDays !== null && (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 365)) {
    return NextResponse.json({ error: 'Trial days: 0–365, or leave empty to keep the current trial.' }, { status: 400 });
  }
  await setOrganizationPlan(id, plan.id, trialDays);
  await logPlatformAction({
    actorId: viewer.id, actorEmail: viewer.email, organizationId: id, action: 'Plan changed',
    details: { from: org.profile?.plan || null, to: plan.id, trialDays }, ip: getClientIp(request)
  });
  return NextResponse.json({ ok: true });
}
