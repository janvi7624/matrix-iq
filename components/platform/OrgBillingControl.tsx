'use client';

import { useMemo, useState } from 'react';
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
import styles from './platform.module.css';

// Organization → Overview → Plan & billing. A standard plan or a custom plan
// made for this organization, plus add-on features; the monthly bill, the max
// cost of serving it and the margin update as you change anything.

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
  canEdit
}: {
  orgId: string;
  /** Active employees today. */
  employees: number;
  current: string;
  custom: OrgCustomPlan | null;
  addOns: OrgAddOn[];
  plans: BillingPlanOption[];
  pricing: PricingModel;
  /** The add-on catalog (Plans → Add-ons), with cost and price per unit. */
  addOnItems: AddOnItem[];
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
    .map(([key, price]) => ({ key: key as ModuleKey, priceMonthly: Number(price) || 0 }));

  const customPlan: OrgCustomPlan | null = isCustom
    ? { employees: customEmployees, modules: custom.modules, priceMonthly: Number(custom.priceMonthly) || 0, extraEmployeePrice: Number(custom.extraEmployeePrice) || 0 }
    : null;
  const bill = orgMonthlyBill({ plan, custom: customPlan, addOns: addOnList, employees });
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
      else next[item.key] = String(addOnMonthly(item, billedEmployees).price);
      return next;
    });
  // Offered add-ons not already in the plan, plus any the organization already has (even if no longer offered).
  const available = addOnItems.filter((i) => !(baseModules as string[]).includes(i.key) && (i.active || i.key in addOns));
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
        addOns: addOnList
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
            const suggested = addOnMonthly(item, billedEmployees);
            return (
              <div key={item.key} className={styles.addOnRow}>
                <input type="checkbox" checked={on} onChange={() => toggleAddOn(item)} disabled={disabled} aria-label={`Add ${item.name}`} />
                <span>
                  {item.name}
                  <span className={styles.muted}>
                    {' '}· {item.kind === 'custom' ? 'other add-on' : item.kind === 'module' ? 'Module Master list price' : 'feature'} · suggested {inr(suggested.price)}/mo
                    {item.charge === 'perEmployee' ? ` (₹${item.unitPrice} × ${billedEmployees})` : ''}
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
                <span className={styles.muted}>{on ? '/ month' : ''}</span>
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
          <span>Add-ons {bill.addOns.length ? `(${bill.addOns.map((a) => nameOf(a.key)).join(', ')})` : ''}</span>
          <span>{inr(bill.addOnsTotal)}</span>
          <span className={styles.quoteTotal}>Total / month (before GST)</span>
          <span className={styles.quoteTotal}>{bill.quoted ? 'Quoted' : inr(bill.total)}</span>
          <span className={styles.muted}>Max cost to serve ({billedEmployees} employees, {bill.modules.length} features)</span>
          <span className={styles.muted}>{inr(maxCost)}</span>
          <span className={styles.muted}>Margin on max cost</span>
          <span className={margin !== null && margin < pricing.marginPct ? styles.negative : styles.positive}>{margin === null ? '—' : `${Math.round(margin)}%`}</span>
        </div>
        <span className={styles.hint}>
          Costs come from the <Link href="/platform/plans/pricing">pricing model</Link>. The Costs page uses this bill as the organization’s revenue while it is active.
        </span>
      </div>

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
