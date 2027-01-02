import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import { overrideIsLive } from '../entitlementRules';
import { ALL_MODULES, type ModuleKey } from '../plans';
import { invalidateEntitlements } from './entitlementCache';
import { listOrgOverrides, revokeOrgOverride } from './entitlementStore';
import { applyScreenChange, loadOrgScreens, loadScreenSections } from './orgScreens';
import { allItems } from './screenPlan';
import { CUSTOM_PLAN_ID, MODULE_ADDON_PREFIX, type OrgAddOn, type OrgCustomPlan } from './pricingShared';
import { getPricingRules } from './pricing';
import { createQuoteRequest, endActiveSubscription, markRequestActive } from './quoteRequestStore';
import { agreedInstallation, installedFor, readInstallation } from './installationCharge';
import { ModulePricingError, storageText, type ModuleBill } from './modulePricing';
import { formatRupees, type PriceDiscount, type PriceLock } from './subscriptionPricing';
import { findOrganization } from './store';
import { recordSubscriptionChange } from './subscriptionStore';

// Turns a priced selection into an organization's subscription. Server only.
//
// Invoices, access and renewals already work from the organization's profile,
// so a module subscription is saved there as its own plan: the agreed monthly
// price, the number of users, the price of each extra user and the modules.
// The prices are the ones in the bill (worked out on our server when it was
// requested), never today's, so what was agreed is what is invoiced.

const BUILT_IN = new Set<string>(ALL_MODULES.map((m) => m.key));

/** The profile fields billing and access read. Pure. */
export function subscriptionProfile(bill: ModuleBill, moduleKeys: readonly string[], terms: { discount: PriceDiscount | null; tiers: PriceLock['tiers']; by: string; at: Date }): Record<string, unknown> {
  const custom: OrgCustomPlan = {
    employees: bill.users.count,
    modules: moduleKeys.filter((k): k is ModuleKey => BUILT_IN.has(k)),
    priceMonthly: bill.monthlyGross,
    extraEmployeePrice: bill.users.rate
  };
  // Commercial modules made in the Module Master are unlocked as add-ons; their price is already in the monthly price.
  const addOns: OrgAddOn[] = moduleKeys.filter((k) => !BUILT_IN.has(k)).map((k) => ({ key: `${MODULE_ADDON_PREFIX}${k}`, priceMonthly: 0 }));
  const priceLock: PriceLock = {
    planId: CUSTOM_PLAN_ID,
    priceMonthly: bill.monthlyGross,
    includedEmployees: bill.users.count,
    extraEmployeePrice: bill.users.rate,
    tiers: terms.tiers,
    annualDiscountPct: bill.yearlyDiscountPct,
    lockedAt: terms.at.toISOString(),
    lockedBy: terms.by
  };
  return { plan: CUSTOM_PLAN_ID, custom, addOns, priceLock, billingCycle: bill.cycle, ...(terms.discount ? { billingDiscount: terms.discount } : {}) };
}

export interface ActivateInput {
  orgId: string;
  bill: ModuleBill;
  by: string;
  /** The request being activated; null = made by the Platform, and recorded as its own row. */
  requestId: string | null;
  /** The special discount already counted in the bill. */
  discount?: PriceDiscount | null;
  /** The organization was just created, so nothing is installed for it yet. */
  isNew?: boolean;
}

export async function activateSubscription(input: ActivateInput): Promise<{ from: string | null; on: string[]; off: string[] }> {
  const { orgId, bill, by } = input;
  const [org, sections, { rules }] = await Promise.all([findOrganization(orgId), loadScreenSections(null), getPricingRules()]);
  if (!org) throw new ModulePricingError('Organization not found.');
  if (org.status === 'deleted') throw new ModulePricingError('A deleted organization cannot have a subscription.');
  const items = new Map(allItems(sections).map((i) => [i.key, i]));
  const picked = [...bill.modules, ...bill.admin.modules];
  const gone = picked.filter((m) => !items.get(m.key)?.moduleKey);
  if (gone.length) throw new ModulePricingError(`No longer available: ${gone.map((m) => m.name).join(', ')}. Ask the customer to choose again, or set the modules on the organization’s page.`);
  const wanted = new Set(picked.map((m) => m.key));
  const moduleKeys = [...new Set(picked.map((m) => items.get(m.key)!.moduleKey as string))];
  const discount = input.discount ?? null;
  const from = typeof org.profile?.plan === 'string' ? org.profile.plan : null;
  const installation = agreedInstallation(bill, input.isNew ? [] : await installedFor(orgId), readInstallation(org.profile?.installation));
  const patch = { ...subscriptionProfile(bill, moduleKeys, { discount, tiers: rules.tiers, by, at: new Date() }), ...(installation ? { installation } : {}) };

  await runUnscoped(() =>
    sequelize.transaction(async (t) => {
      // Two people activating for the same organization wait for each other.
      await sequelize.query('SELECT id FROM organizations WHERE id = :orgId FOR UPDATE', { replacements: { orgId }, transaction: t });
      await endActiveSubscription(orgId, input.requestId, t);
      if (input.requestId) {
        if (!(await markRequestActive(input.requestId, orgId, by, t))) throw new ModulePricingError('This request was already closed or used. Refresh the page.');
      } else {
        await createQuoteRequest(
          { name: by, company: org.name, email: by, mobile: '', designation: '', city: '', industry: '', teamSize: '', interests: [], preferredDate: '', message: '', bill, organizationId: orgId, source: 'platform', ip: '' },
          { active: true, by, transaction: t }
        );
      }
      await sequelize.query(
        `UPDATE organizations
            SET profile = (COALESCE(profile, '{}'::jsonb) - 'custom' - 'addOns' - 'priceLock' - 'billingCycle' - 'billingDiscount') || CAST(:patch AS jsonb),
                updated_at = NOW()
          WHERE id = :orgId`,
        { replacements: { orgId, patch: JSON.stringify(patch) }, transaction: t }
      );
    })
  );
  invalidateEntitlements(orgId);
  await recordSubscriptionChange({
    organizationId: orgId,
    changeType: from ? 'change' : 'new',
    fromPlan: from,
    toPlan: CUSTOM_PLAN_ID,
    cycle: bill.cycle,
    employees: bill.users.count,
    lock: patch.priceLock as PriceLock,
    addOns: patch.addOns as OrgAddOn[],
    discount,
    monthlySubtotal: bill.monthlySubtotal,
    note: `${picked.length} modules, ${bill.users.count.toLocaleString('en-IN')} users, ${storageText(bill)}.${bill.installation?.amount ? ` Installation ${formatRupees(bill.installation.amount)} once, before GST.` : ''}`,
    by
  });

  // The price is agreed for the whole selection, so a module given separately
  // earlier must not be billed on top. Modules built for this organization
  // ('custom') and restrictions are not part of the selection and stay.
  const sold = new Set([...items.values()].map((i) => i.moduleKey).filter(Boolean));
  const now = new Date();
  for (const o of await listOrgOverrides(orgId)) {
    if ((o.source === 'assigned' || o.source === 'promo') && sold.has(o.moduleKey) && overrideIsLive(o, now)) await revokeOrgOverride(orgId, o.id, by);
  }
  // Exactly the picked modules on. Ones not offered to everyone are left as they are.
  const { on: onNow } = await loadOrgScreens(orgId);
  const on = [...wanted].filter((k) => !onNow.includes(k));
  const off = onNow.filter((k) => items.has(k) && !wanted.has(k));
  if (on.length || off.length) await applyScreenChange(orgId, { on, off, reason: 'Module-based subscription', prices: {} }, by);
  return { from, on, off };
}
