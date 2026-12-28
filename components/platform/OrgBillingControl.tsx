'use client';

import { Fragment, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/ui/AppLink';
import Select from '@/components/ui/Select';
import { useToast } from '@/components/ui/ToastProvider';
import { MODULE_GROUPS, type ModuleKey } from '@/lib/plans';
import {
  CUSTOM_PLAN_ID,
  addOnMonthly,
  marginOnCost,
  orgMonthlyBill,
  quotePrice,
  type AddOnItem,
  type BillPlan,
  type OrgAddOn,
  type OrgCustomPlan,
  type PricingModel
} from '@/lib/platform/pricingShared';
import { cycleCharges, fromPaise, lockDiffers, toPaise, type BillingCycle, type MultiplierTier, type PriceDiscount, type PriceLock } from '@/lib/platform/subscriptionPricing';
import styles from './platform.module.css';

// Organization → Overview → Plan & billing. A standard plan or a custom plan
// made for this organization, plus add-on features, billing cycle and a
// negotiated discount; the bill (from the one subscription calculator), the
// max cost of serving it and the margin update as you change anything.
// The organization is billed at its LOCKED prices; renewing moves it to
// today's list prices.

export interface BillingPlanOption extends BillPlan {
  id: string;
  name: string;
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export default function OrgBillingControl({
  orgId,
  employees,
  current,
  custom: initialCustom,
  addOns: initialAddOns,
  plans,
  pricing,
  addOnItems,
  tiers,
  lock,
  cycle: initialCycle,
  discount: initialDiscount,
  canEdit,
  moduleAdjustments = []
}: {
  orgId: string;
  /** Active employees today. */
  employees: number;
  current: string;
  custom: OrgCustomPlan | null;
  addOns: OrgAddOn[];
  plans: BillingPlanOption[];
  pricing: PricingModel;
  /** Modules turned on (+ their price) or plan modules turned off (−) on the Modules tab. */
  moduleAdjustments?: { label: string; amount: number }[];
  /** The add-on catalog (Plans → Add-ons), with cost and price per unit. */
  addOnItems: AddOnItem[];
  /** Employee tiers today (Billing rules); a lock carries its own. */
  tiers: MultiplierTier[];
  lock: PriceLock | null;
  cycle: BillingCycle;
  discount: PriceDiscount | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [planId, setPlanId] = useState(current || plans[0]?.id || CUSTOM_PLAN_ID);
  const [custom, setCustom] = useState({
    employees: String(initialCustom?.employees ?? Math.max(employees, 10)),
    modules: (initialCustom?.modules ?? plans.find((p) => p.id === current)?.modules ?? []) as ModuleKey[],
    priceMonthly: initialCustom ? String(initialCustom.priceMonthly) : '',
    extraEmployeePrice: initialCustom ? String(initialCustom.extraEmployeePrice) : ''
  });
  // Add-ons: key → price text (only the ticked ones are in the map).
  const [addOns, setAddOns] = useState<Record<string, string>>(() => Object.fromEntries(initialAddOns.map((a) => [a.key, String(a.priceMonthly)])));
  const [trialDays, setTrialDays] = useState('');
  const [cycle, setCycle] = useState<BillingCycle>(initialCycle);
  const [discountType, setDiscountType] = useState<'percent' | 'amount'>(initialDiscount?.type ?? 'percent');
  const [discountValue, setDiscountValue] = useState(initialDiscount ? String(initialDiscount.value) : '');
  const [busy, setBusy] = useState(false);

  const isCustom = planId === CUSTOM_PLAN_ID;
  const plan = isCustom ? null : plans.find((p) => p.id === planId) ?? null;
  const customEmployees = Math.max(0, Math.floor(Number(custom.employees) || 0));
  const baseModules: ModuleKey[] = isCustom ? custom.modules : plan?.modules ?? [];
  const included = isCustom ? customEmployees : plan?.included_users ?? null;
  // Add-ons and costs are worked out for the employees billed: what the plan includes, or more if they have more.
  const billedEmployees = Math.max(employees, included ?? employees);

  const customQuote = useMemo(() => quotePrice(pricing, { employees: customEmployees, modules: custom.modules }), [pricing, customEmployees, custom.modules]);

  const itemByKey = new Map(addOnItems.map((i) => [i.key, i]));
  const addOnList: OrgAddOn[] = Object.entries(addOns)
    .filter(([k]) => !(baseModules as string[]).includes(k))
    .map(([key, price]) => {
      const held = initialAddOns.find((a) => a.key === key);
      // A kept add-on keeps the scaling it was sold with; a new one scales like its catalog item (the server decides the same).
      const scaling = held ? held.scaling : itemByKey.get(key)?.charge;
      return { key: key as ModuleKey, priceMonthly: Number(price) || 0, ...(scaling && scaling !== 'flat' ? { scaling } : {}) };
    });

  const customPlan: OrgCustomPlan | null = isCustom
    ? { employees: customEmployees, modules: custom.modules, priceMonthly: Number(custom.priceMonthly) || 0, extraEmployeePrice: Number(custom.extraEmployeePrice) || 0 }
    : null;
  // Same plan as today: its locked prices. Another plan: that plan's list prices are locked on save.
  const activeLock = !isCustom && lock && lock.planId === planId ? lock : null;
  const discountNumber = Number(discountValue);
  const discount: PriceDiscount | null = discountValue !== '' && Number.isFinite(discountNumber) && discountNumber > 0 ? { type: discountType, value: discountNumber } : null;
  const bill = orgMonthlyBill({ plan, custom: customPlan, addOns: addOnList, employees, lock: activeLock, discount, tiers });
  const annualPct = activeLock?.annualDiscountPct ?? 10;
  const yearly = cycleCharges(toPaise(bill.total), 'yearly', annualPct);
  const renewable = !!(activeLock && plan && lockDiffers(activeLock, { priceMonthly: plan.price_monthly, includedEmployees: plan.included_users, extraEmployeePrice: plan.extra_user_price }, { tiers, annualDiscountPct: annualPct }));
  // Max cost: the plan's features for these employees, plus each non-feature add-on's own cost.
  const cost = quotePrice(pricing, { employees: billedEmployees, modules: bill.modules });
  const otherAddOnCost = bill.addOns
    .map((a) => itemByKey.get(a.key))
    .filter((i): i is AddOnItem => !!i && i.kind === 'custom')
    .reduce((n, i) => n + addOnMonthly(i, billedEmployees).maxCost, 0);
  const maxCost = cost.maxCost + otherAddOnCost;
  const margin = bill.quoted ? null : marginOnCost(bill.total, maxCost);

  const toggleCustomModule = (key: ModuleKey) =>
    setCustom((c) => ({ ...c, modules: c.modules.includes(key) ? c.modules.filter((m) => m !== key) : [...c.modules, key] }));
  const toggleAddOn = (item: AddOnItem) =>
    setAddOns((a) => {
      const next = { ...a };
      if (item.key in next) delete next[item.key];
      // Tiered: the base price (scaled on every bill); others: the monthly price.
      else next[item.key] = String(item.charge === 'tiered' ? item.unitPrice : addOnMonthly(item, billedEmployees, 1, tiers).price);
      return next;
    });
  // Offered add-ons not already in the plan, plus any the organization already has (even if no longer offered).
  const available = addOnItems.filter((i) => !(baseModules as string[]).includes(i.key) && ((i.active && i.priced !== false) || i.key in addOns));
  const nameOf = (key: string) => itemByKey.get(key)?.name ?? key;
  const useCustomQuote = () =>
    setCustom((c) => ({ ...c, priceMonthly: String(customQuote.priceMonthly), extraEmployeePrice: String(customQuote.extraEmployeePrice) }));

  async function save() {
    setBusy(true);
    const response = await fetch(`/api/platform/organizations/${orgId}/plan`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plan: planId,
        trialDays: trialDays === '' ? null : Number(trialDays),
        custom: isCustom ? { ...custom, employees: customEmployees } : undefined,
        addOns: addOnList,
        cycle,
        discount: discount ?? null
      })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      toast.error(data?.error || 'Could not save the plan.');
      return;
    }
    toast.success('Plan saved.');
    setTrialDays('');
    router.refresh();
  }

  async function renew() {
    setBusy(true);
    const response = await fetch(`/api/platform/organizations/${orgId}/subscription`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'renew' })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      toast.error(data?.error || 'Could not renew.');
      return;
    }
    toast.success(`Renewed at list prices: ${inr(data.monthlyBefore)} → ${inr(data.monthlyAfter)} a month.`);
    router.refresh();
  }

  const disabled = !canEdit || busy;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className={styles.form}>
        <div className={styles.field}>
          <label>Plan</label>
          <Select value={planId} onChange={(e) => setPlanId(e.target.value)} disabled={disabled} aria-label="Plan">
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {p.price_monthly === null ? 'quoted' : `${inr(p.price_monthly)}/mo`}, {p.included_users ?? 'unlimited'} employees, {p.modules.length} features
              </option>
            ))}
            <option value={CUSTOM_PLAN_ID}>Custom plan (made for this organization)</option>
          </Select>
        </div>
        <div className={styles.field}>
          <label>Billing cycle</label>
          <Select value={cycle} onChange={(e) => setCycle(e.target.value as BillingCycle)} disabled={disabled} aria-label="Billing cycle">
            <option value="monthly">Monthly — one invoice a month</option>
            <option value="yearly">Yearly — 12 months less {annualPct}%, invoiced once a year</option>
          </Select>
        </div>
        <div className={styles.field}>
          <label htmlFor={`disc-${orgId}`}>Negotiated discount</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <Select value={discountType} onChange={(e) => setDiscountType(e.target.value as 'percent' | 'amount')} disabled={disabled} aria-label="Discount type">
              <option value="percent">%</option>
              <option value="amount">₹ / month</option>
            </Select>
            <input id={`disc-${orgId}`} inputMode="decimal" placeholder="None" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} disabled={disabled} />
          </div>
          <span className={styles.hint}>Taken off every month, before GST.</span>
        </div>
        <div className={styles.field}>
          <label htmlFor={`trial-${orgId}`}>Start / extend trial (days)</label>
          <input id={`trial-${orgId}`} inputMode="numeric" placeholder="Leave empty to keep the current trial" value={trialDays} onChange={(e) => setTrialDays(e.target.value)} disabled={disabled} />
        </div>

        {isCustom && (
          <>
            <div className={styles.section}>Custom plan</div>
            <div className={styles.field}>
              <label htmlFor={`c-emp-${orgId}`}>Employees included</label>
              <input id={`c-emp-${orgId}`} inputMode="numeric" value={custom.employees} onChange={(e) => setCustom((c) => ({ ...c, employees: e.target.value }))} disabled={disabled} />
              <span className={styles.hint}>{employees} active today.</span>
            </div>
            <div className={styles.field}>
              <label htmlFor={`c-price-${orgId}`}>Price, ₹ / month</label>
              <input id={`c-price-${orgId}`} inputMode="decimal" value={custom.priceMonthly} onChange={(e) => setCustom((c) => ({ ...c, priceMonthly: e.target.value }))} disabled={disabled} placeholder={String(customQuote.priceMonthly)} />
              <span className={styles.hint}>Cost-based: {inr(customQuote.priceMonthly)} (max cost {inr(customQuote.maxCost)} + {pricing.marginPct}%).</span>
            </div>
            <div className={styles.field}>
              <label htmlFor={`c-extra-${orgId}`}>Each extra employee, ₹ / month</label>
              <input id={`c-extra-${orgId}`} inputMode="decimal" value={custom.extraEmployeePrice} onChange={(e) => setCustom((c) => ({ ...c, extraEmployeePrice: e.target.value }))} disabled={disabled} placeholder={String(customQuote.extraEmployeePrice)} />
              <span className={styles.hint}>Charged for each active employee above the number included.</span>
            </div>
            <div className={styles.field} style={{ justifyContent: 'flex-end' }}>
              {canEdit && <button type="button" className={styles.secondary} onClick={useCustomQuote} disabled={busy}>Use cost-based prices</button>}
            </div>
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label>Features in the custom plan ({custom.modules.length})</label>
              <div className={styles.featureCostGrid}>
                {MODULE_GROUPS.flatMap((g) => g.modules).map((m) => (
                  <label key={m.key} className={styles.checkLine}>
                    <input type="checkbox" checked={custom.modules.includes(m.key)} onChange={() => toggleCustomModule(m.key)} disabled={disabled} /> {m.name}
                  </label>
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      <div>
        <div className={styles.section} style={{ marginBottom: 6 }}>Add-on features</div>
        <p className={styles.hint} style={{ margin: '0 0 8px' }}>
          Features not in the plan and other add-ons, paid for on top. The price starts at the add-on’s price for {billedEmployees} employees (from{' '}
          <Link href="/platform/plans/add-ons">Add-ons</Link>), or at a module’s list price per month (from the <Link href="/platform/modules">Module Master</Link>); you can change it for this organization.
        </p>
        <div className={styles.addOnList}>
          {available.map((item) => {
            const on = item.key in addOns;
            const suggested = addOnMonthly(item, employees, 1, activeLock?.tiers ?? tiers);
            return (
              <div key={item.key} className={styles.addOnRow}>
                <input type="checkbox" checked={on} onChange={() => toggleAddOn(item)} disabled={disabled} aria-label={`Add ${item.name}`} />
                <span>
                  {item.name}
                  <span className={styles.muted}>
                    {' '}· {item.kind === 'custom' ? 'other add-on' : item.kind === 'module' ? 'Module Master list price' : 'feature'} · list {inr(item.unitPrice)}
                    {item.charge === 'tiered' ? ` × ${suggested.multiplier} = ${inr(suggested.price)}/mo` : item.charge === 'perEmployee' ? ` × ${billedEmployees} = ${inr(suggested.price)}/mo` : '/mo'}
                    {!item.active ? ' · no longer offered' : ''}
                  </span>
                </span>
                {on ? (
                  <input
                    inputMode="decimal"
                    value={addOns[item.key]}
                    onChange={(e) => setAddOns((a) => ({ ...a, [item.key]: e.target.value }))}
                    disabled={disabled}
                    aria-label={`${item.name} add-on price per month`}
                  />
                ) : (
                  <span />
                )}
                <span className={styles.muted}>{on ? (bill.addOns.find((a) => a.key === item.key)?.scaling === 'tiered' || (!initialAddOns.some((h) => h.key === item.key) && item.charge === 'tiered') ? `base / mo × ${bill.multiplier}` : '/ month') : ''}</span>
              </div>
            );
          })}
          {available.length === 0 && <span className={styles.muted}>No add-ons to offer — this plan already has every feature, and no other add-ons are offered.</span>}
        </div>
      </div>

      <div className={styles.quoteBox}>
        <strong>Monthly bill</strong>
        <div className={styles.billGrid}>
          <span>{isCustom ? 'Custom plan' : plan?.name ?? 'Plan'}{included !== null ? ` (${included} employees)` : ''}</span>
          <span>{bill.planPrice === null ? 'Quoted' : inr(bill.planPrice)}</span>
          <span>Extra employees {bill.extraEmployees ? `(${bill.extraEmployees} × ₹${bill.extraEmployeePrice.toLocaleString('en-IN')})` : ''}</span>
          <span>{inr(bill.extraEmployeesTotal)}</span>
          <span>Add-ons {bill.addOns.length ? `(${bill.addOns.map((a) => `${nameOf(a.key)}${a.multiplier !== 1 ? ` × ${a.multiplier}` : ''}`).join(', ')})` : ''}</span>
          <span>{inr(bill.addOnsTotal)}</span>
          {bill.discount > 0 && (
            <>
              <span>Negotiated discount</span>
              <span>−{inr(bill.discount)}</span>
            </>
          )}
          {moduleAdjustments.map((a) => (
            <Fragment key={a.label}>
              <span>{a.label}</span>
              <span>{a.amount < 0 ? `−${inr(-a.amount)}` : inr(a.amount)}</span>
            </Fragment>
          ))}
          <span className={styles.quoteTotal}>Total / month (before GST)</span>
          <span className={styles.quoteTotal}>{bill.quoted ? 'Quoted' : inr(Math.max(0, bill.total + moduleAdjustments.reduce((n, a) => n + a.amount, 0)))}</span>
          {cycle === 'yearly' && !bill.quoted && (
            <>
              <span>Yearly: × 12 less {annualPct}%</span>
              <span>{inr(fromPaise(yearly.taxablePaise))}</span>
            </>
          )}
          <span className={styles.muted}>Max cost to serve ({billedEmployees} employees, {bill.modules.length} features)</span>
          <span className={styles.muted}>{inr(maxCost)}</span>
          <span className={styles.muted}>Margin on max cost</span>
          <span className={margin !== null && margin < pricing.marginPct ? styles.negative : styles.positive}>{margin === null ? '—' : `${Math.round(margin)}%`}</span>
        </div>
        <span className={styles.hint}>
          Costs come from the <Link href="/platform/plans/pricing">pricing model</Link>. The Costs page uses this bill as the organization’s revenue while it is active.
        </span>
      </div>

      {!isCustom && (
        <div className={styles.quoteBox}>
          <strong>Price lock</strong>
          {activeLock ? (
            <span className={styles.hint}>
              Billed at the prices locked {activeLock.lockedAt ? `on ${new Date(activeLock.lockedAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}` : ''}
              {activeLock.lockedBy ? ` by ${activeLock.lockedBy}` : ''}: {activeLock.priceMonthly === null ? 'quoted' : inr(activeLock.priceMonthly)} / month,{' '}
              {activeLock.includedEmployees ?? 'unlimited'} employees, {inr(activeLock.extraEmployeePrice ?? 0)} per extra employee.
              {renewable
                ? ` Today's list prices are ${plan?.price_monthly === null ? 'quoted' : inr(plan?.price_monthly ?? 0)} / month and ${inr(plan?.extra_user_price ?? 0)} per extra employee — they apply only after renewal.`
                : ' Same as today’s list prices.'}
            </span>
          ) : (
            <span className={styles.hint}>Saving locks {plan?.name ?? 'the plan'}’s list prices today; later list-price changes won’t reprice this organization until it is renewed.</span>
          )}
          {canEdit && activeLock && renewable && (
            <div>
              <button type="button" className={styles.secondary} onClick={renew} disabled={busy}>Renew at today’s list prices</button>
            </div>
          )}
        </div>
      )}

      {canEdit && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className={styles.primary} onClick={save} disabled={busy || (isCustom && !custom.modules.length)}>
            {busy ? 'Saving…' : 'Save plan & add-ons'}
          </button>
        </div>
      )}
    </div>
  );
}
