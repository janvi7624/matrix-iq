import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { isUuid } from '@/lib/db';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { findOrganization, logPlatformAction } from '@/lib/platform/store';
import { getPlatformPlan, setOrganizationBilling, setOrganizationPlan } from '@/lib/platform/planStore';
import { addOnScaling, CUSTOM_PLAN_ID, orgMonthlyBill, parseOrgBillingInput, readOrgBilling } from '@/lib/platform/pricingShared';
import { getAddOns, getPricingRules } from '@/lib/platform/pricing';
import { lockPrices, parseDiscount, type BillingCycle } from '@/lib/platform/subscriptionPricing';
import { classifyPlanChange, pricePlanOf, recordSubscriptionChange, setOrganizationTerms } from '@/lib/platform/subscriptionStore';

// Change an organization's plan — a standard plan or a custom one made for it —
// its add-on features, billing cycle and negotiated discount, and optionally
// (re)start a trial of N days.
//
// Prices: moving to a different plan locks that plan's list prices today
// (profile.priceLock). Staying on the same plan keeps the prices already
// locked — a list-price change in the Platform never reprices an existing
// customer; that happens only on renewal (…/subscription).
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageOrganizations')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const org = await findOrganization(id);
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'A deleted organization cannot change plan.' }, { status: 400 });
  const body = await request.json().catch(() => null);
  const planId = typeof body?.plan === 'string' ? body.plan : '';
  const isCustom = planId === CUSTOM_PLAN_ID;
  const currentPlanId = typeof org.profile?.plan === 'string' ? org.profile.plan : null;
  const plan = planId && !isCustom ? await getPlatformPlan(planId) : null;
  if (!plan && !isCustom) return NextResponse.json({ error: 'Pick an existing plan, or Custom plan.' }, { status: 400 });
  // A retired or archived plan can't be picked — an organization already on it may stay.
  if (plan && plan.id !== currentPlanId && (!plan.is_active || plan.archived_at)) {
    return NextResponse.json({ error: `${plan.name} is no longer offered. Pick an active plan.` }, { status: 400 });
  }
  const before = readOrgBilling(org.profile);
  // Add-ons that can be sold: the offered ones, plus any this organization already has.
  const held = new Set(before.addOns.map((a) => a.key));
  const { items } = await getAddOns();
  const offered = items.filter((i) => (i.active && i.priced !== false) || held.has(i.key));
  const sellable = new Map(offered.map((i) => [i.key, i.name]));
  const scaling = new Map(offered.map((i) => [i.key, addOnScaling(i)]));
  let billing;
  let discount;
  try {
    billing = parseOrgBillingInput({ custom: body?.custom, addOns: body?.addOns }, isCustom, plan?.modules ?? [], sellable, { scaling, held: before.addOns });
    discount = body?.discount === undefined ? before.discount : parseDiscount(body.discount);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Check the plan details.' }, { status: 400 });
  }
  const cycle: BillingCycle = body?.cycle === undefined ? before.cycle : body.cycle === 'yearly' ? 'yearly' : 'monthly';
  const trialDays = body?.trialDays === undefined || body?.trialDays === '' || body?.trialDays === null ? null : Number(body.trialDays);
  if (trialDays !== null && (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 365)) {
    return NextResponse.json({ error: 'Trial days: 0–365, or leave empty to keep the current trial.' }, { status: 400 });
  }

  const { rules } = await getPricingRules();
  const samePlan = !isCustom && plan!.id === currentPlanId;
  // Same plan: keep the agreed prices (or lock today's if it never had a lock). New plan: lock its list prices now.
  const lock = isCustom ? null : samePlan && before.lock ? before.lock : lockPrices(pricePlanOf(plan!), rules, viewer.email);
  const nextPlanId = isCustom ? CUSTOM_PLAN_ID : plan!.id;

  await setOrganizationPlan(id, nextPlanId, trialDays);
  await setOrganizationBilling(id, billing);
  await setOrganizationTerms(id, { lock, cycle, discount });

  const bill = orgMonthlyBill({ plan, custom: billing.custom, addOns: billing.addOns, employees: org.user_count ?? 0, lock, discount, tiers: rules.tiers });
  const previousPlan = currentPlanId && currentPlanId !== CUSTOM_PLAN_ID ? await getPlatformPlan(currentPlanId) : null;
  await recordSubscriptionChange({
    organizationId: id,
    changeType: !currentPlanId ? 'new' : samePlan || (isCustom && currentPlanId === CUSTOM_PLAN_ID) ? 'change' : classifyPlanChange(previousPlan, plan),
    fromPlan: currentPlanId,
    toPlan: nextPlanId,
    cycle,
    employees: org.user_count ?? 0,
    lock,
    addOns: billing.addOns,
    discount,
    monthlySubtotal: bill.quoted ? null : bill.total,
    note: isCustom ? 'Custom plan.' : samePlan && before.lock ? 'Same plan: prices stay as locked.' : `Locked at ${plan!.name} list prices.`,
    by: viewer.email
  });
  await logPlatformAction({
    actorId: viewer.id, actorEmail: viewer.email, organizationId: id, action: 'Plan changed',
    details: {
      from: { plan: currentPlanId, ...before },
      to: { plan: nextPlanId, ...billing, lock, cycle, discount },
      monthlySubtotal: bill.quoted ? null : bill.total,
      trialDays
    },
    ip: getClientIp(request)
  });
  return NextResponse.json({ ok: true });
}
