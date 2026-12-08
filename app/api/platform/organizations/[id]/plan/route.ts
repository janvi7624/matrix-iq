import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { isUuid } from '@/lib/db';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { findOrganization, logPlatformAction } from '@/lib/platform/store';
import { getPlatformPlan, setOrganizationBilling, setOrganizationPlan } from '@/lib/platform/planStore';
import { CUSTOM_PLAN_ID, parseOrgBillingInput, readOrgBilling } from '@/lib/platform/pricingShared';
import { getAddOns } from '@/lib/platform/pricing';

// Change an organization's plan — a standard plan or a custom one made for it —
// and its add-on features, and optionally (re)start a trial of N days.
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
  const isCustom = planId === CUSTOM_PLAN_ID;
  const plan = planId && !isCustom ? await getPlatformPlan(planId) : null;
  if (!plan && !isCustom) return NextResponse.json({ error: 'Pick an existing plan, or Custom plan.' }, { status: 400 });
  // Add-ons that can be sold: the offered ones, plus any this organization already has.
  const held = new Set(readOrgBilling(org.profile).addOns.map((a) => a.key));
  const { items } = await getAddOns();
  const sellable = new Map(items.filter((i) => i.active || held.has(i.key)).map((i) => [i.key, i.name]));
  let billing;
  try {
    billing = parseOrgBillingInput({ custom: body?.custom, addOns: body?.addOns }, isCustom, plan?.modules ?? [], sellable);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Check the plan details.' }, { status: 400 });
  }
  const trialDays = body?.trialDays === undefined || body?.trialDays === '' || body?.trialDays === null ? null : Number(body.trialDays);
  if (trialDays !== null && (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 365)) {
    return NextResponse.json({ error: 'Trial days: 0–365, or leave empty to keep the current trial.' }, { status: 400 });
  }
  const before = readOrgBilling(org.profile);
  await setOrganizationPlan(id, isCustom ? CUSTOM_PLAN_ID : plan!.id, trialDays);
  await setOrganizationBilling(id, billing);
  await logPlatformAction({
    actorId: viewer.id, actorEmail: viewer.email, organizationId: id, action: 'Plan changed',
    details: { from: { plan: org.profile?.plan || null, ...before }, to: { plan: isCustom ? CUSTOM_PLAN_ID : plan!.id, ...billing }, trialDays }, ip: getClientIp(request)
  });
  return NextResponse.json({ ok: true });
}
