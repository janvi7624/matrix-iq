'use client';

import { useEffect, useMemo, useState } from 'react';
import { useEstimatorState } from './useEstimatorState';
import { formatMoney } from '@/lib/format';
import { selectAllOnFocus } from '@/lib/numberInputHelpers';
import { DomainResult, LineItem } from '@/lib/types';
import type { Plan } from '@/lib/plans';
import { calculateSubscription, DEFAULT_PRICING_RULES, fromPaise, type PricingRules } from '@/lib/platform/subscriptionPricing';
import { MEETIQ, NTALK, billedMinutes } from '@/lib/data/aiServices';
import type { ServicePrices } from '@/lib/data/fixedPrices';
import { useFixedPrices } from '../ui/useProductCatalog';
import styles from '../calculator.module.css';
import Select from '../ui/Select';
import PricesMissing from './PricesMissing';

interface EstimatorProps {
  active: boolean;
  onResultChange: (result: DomainResult) => void;
}

const num = (v: string) => Math.max(0, Number(v) || 0);
const fmtInt = (n: number) => n.toLocaleString('en-IN');

function MinutesField({ id, value, onChange, min }: { id: string; value: string; onChange: (v: string) => void; min: number }) {
  const below = value !== '' && num(value) < min;
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>Minutes to buy (minimum {fmtInt(min)})</label>
      <input id={id} type="number" min={min} step={500} className={styles.formControl} value={value} onFocus={selectAllOnFocus} onChange={(e) => onChange(e.target.value)} />
      {below && <span className={styles.small}>Minimum purchase is {fmtInt(min)} minutes — billed as {fmtInt(min)}.</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// MatrixIQ — plans come from Platform → Plans & pricing (same as /pricing).
// ---------------------------------------------------------------------------
export function MatrixIqEstimator({ active, onResultChange }: EstimatorProps) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loadError, setLoadError] = useState('');
  const [planId, setPlanId] = useEstimatorState('matrixiq.planId', '');
  const [cycle, setCycle] = useEstimatorState<'monthly' | 'yearly'>('matrixiq.cycle', 'yearly');
  const [periods, setPeriods] = useEstimatorState('matrixiq.periods', '1');
  const [users, setUsers] = useEstimatorState('matrixiq.users', '');
  const [customPrice, setCustomPrice] = useEstimatorState('matrixiq.customPrice', '');
  const [rules, setRules] = useState<PricingRules>(DEFAULT_PRICING_RULES);

  useEffect(() => {
    fetch('/api/quotation/matrixiq-plans')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data: { plans: Plan[]; tiers: PricingRules['tiers']; annualDiscountPct: number }) => {
        const list = data.plans;
        setPlans(list);
        setRules({ tiers: data.tiers, annualDiscountPct: data.annualDiscountPct });
        const pick = list.find((p) => p.featured) ?? list[0];
        // A plan that came back with a draft stays, as long as it is still offered.
        if (pick) setPlanId((current) => (list.some((p) => p.id === current) ? current : pick.id));
      })
      .catch(() => setLoadError('Could not load MatrixIQ plans. Refresh to try again.'));
  }, [setPlanId]);

  const plan = plans.find((p) => p.id === planId);
  const quoted = plan ? plan.monthlyPrice === null : false;

  const result = useMemo<DomainResult | null>(() => {
    if (!plan) return null;
    const n = Math.max(1, Math.round(num(periods)) || 1);
    const unit = cycle === 'yearly' ? 'Year' : 'Month';
    // The shared subscription calculator: overage, annual discount and rounding as on every MatrixIQ quote and invoice.
    const price = calculateSubscription({
      plan: { id: plan.id, name: plan.name, priceMonthly: plan.monthlyPrice, includedEmployees: plan.includedUsers, extraEmployeePrice: plan.extraUserPrice, modules: plan.modules },
      employees: Math.max(plan.includedUsers ?? 1, Math.round(num(users)) || 0),
      negotiated: quoted ? { planPrice: num(customPrice) } : null,
      cycle,
      rules,
      gstRate: 0
    });
    const yearly = cycle === 'yearly';
    const keep = yearly ? 1 - price.annualDiscountPct / 100 : 1;
    // Per period (month or year); the plan line takes any paisa of rounding so the lines add up to the calculator's total.
    const overagePerPeriod = yearly ? Math.round(price.overagePaise * 12 * keep) : price.overagePaise;
    const planPerPeriod = price.due.recurringPaise - overagePerPeriod;
    const lineItems: LineItem[] = [
      {
        description: `MatrixIQ ${plan.name} plan — ${plan.tagline}${plan.includedUsers !== null ? ` (${plan.includedUsers} users included)` : ' (unlimited users)'}${yearly && price.annualDiscountPct > 0 ? ` — yearly, ${price.annualDiscountPct}% annual discount` : ''}`,
        qty: n,
        rate: fromPaise(planPerPeriod),
        amount: fromPaise(planPerPeriod * n),
        unit
      }
    ];
    if (price.extraEmployees > 0 && price.extraEmployeeRatePaise > 0) {
      const ratePerUser = fromPaise(Math.round(overagePerPeriod / price.extraEmployees) * n);
      lineItems.push({
        description: `Additional users × ${price.extraEmployees} (₹${fromPaise(price.extraEmployeeRatePaise)}/user/month${yearly ? ` × 12 months less ${price.annualDiscountPct}%` : ''} × ${n} ${yearly ? 'year' : 'month'}${n === 1 ? '' : 's'})`,
        qty: price.extraEmployees,
        rate: ratePerUser,
        amount: fromPaise(overagePerPeriod * n),
        unit: 'Users'
      });
    }
    const subtotal = lineItems.reduce((s, l) => s + l.amount, 0);
    return {
      label: `MatrixIQ — ${plan.name} plan`,
      domainKey: 'ai',
      lineItems,
      subtotal,
      summary: [
        { label: 'Plan', value: plan.name },
        { label: 'Billing', value: `${n} × ${cycle === 'yearly' ? 'year' : 'month'}` },
        { label: 'Subtotal', value: formatMoney(subtotal) }
      ]
    };
  }, [plan, cycle, periods, users, customPrice, quoted, rules]);

  useEffect(() => {
    if (active && result) onResultChange(result);
  }, [active, result, onResultChange]);

  return (
    <section className={`${styles.sectionPanel} ${active ? '' : styles.hidden}`}>
      <h2 className={styles.h2}>MatrixIQ Estimator</h2>
      <p className={styles.small}>Plans and prices come from Platform → Plans &amp; pricing, the same as the public pricing page. Change them there.</p>
      {loadError && <p className={styles.small}>{loadError}</p>}
      {plans.length > 0 && (
        <>
          <div className={`${styles.row} ${styles.columns}`}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="miqPlan">Plan</label>
              <Select id="miqPlan" value={planId} onChange={(e) => setPlanId(e.target.value)}>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}{p.monthlyPrice !== null ? ` — ${formatMoney(p.monthlyPrice)}/mo` : ' — custom price'}{p.featured ? ' (most popular)' : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="miqCycle">Billing</label>
              <Select id="miqCycle" value={cycle} onChange={(e) => setCycle(e.target.value as 'monthly' | 'yearly')}>
                <option value="yearly">Yearly{plan?.yearlyPrice ? ` — ${formatMoney(plan.yearlyPrice)}/year` : ''}</option>
                <option value="monthly">Monthly{plan?.monthlyPrice ? ` — ${formatMoney(plan.monthlyPrice)}/month` : ''}</option>
              </Select>
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="miqPeriods">Number of {cycle === 'yearly' ? 'years' : 'months'}</label>
              <input id="miqPeriods" type="number" min={1} className={styles.formControl} value={periods} onFocus={selectAllOnFocus} onChange={(e) => setPeriods(e.target.value)} />
            </div>
          </div>
          <div className={`${styles.row} ${styles.columns}`}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="miqUsers">Total users needed</label>
              <input id="miqUsers" type="number" min={0} className={styles.formControl} value={users} placeholder={plan?.includedUsers ? String(plan.includedUsers) : 'Unlimited'} onFocus={selectAllOnFocus} onChange={(e) => setUsers(e.target.value)} />
              {plan && plan.includedUsers !== null && <span className={styles.small}>{plan.includedUsers} included{plan.extraUserPrice ? ` · extra users ₹${plan.extraUserPrice}/user/month` : ''}</span>}
            </div>
            {quoted && (
              <div className={styles.field}>
                <label className={styles.label} htmlFor="miqCustom">Agreed plan price per month (₹)</label>
                <input id="miqCustom" type="number" min={0} className={styles.formControl} value={customPrice} onFocus={selectAllOnFocus} onChange={(e) => setCustomPrice(e.target.value)} />
              </div>
            )}
          </div>
          {plan && <p className={styles.small}>Includes: {plan.highlights.join(' · ')}</p>}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// MeetIQ — per minute, min 5,000 minutes; optional NT-MIQ-2802 hardware with
// 5,000 free minutes.
// ---------------------------------------------------------------------------
export function MeetIqEstimator(props: EstimatorProps) {
  const prices = useFixedPrices('services');
  return prices ? <MeetIqEstimatorPriced {...props} prices={prices} /> : <PricesMissing active={props.active} />;
}

function MeetIqEstimatorPriced({ active, onResultChange, prices }: EstimatorProps & { prices: ServicePrices }) {
  const [minutes, setMinutes] = useEstimatorState('meetiq.minutes', String(MEETIQ.minMinutes));
  const [withHardware, setWithHardware] = useEstimatorState('meetiq.withHardware', false);
  const [hwQty, setHwQty] = useEstimatorState('meetiq.hwQty', '1');

  const result = useMemo<DomainResult>(() => {
    const billed = billedMinutes(num(minutes), MEETIQ.minMinutes);
    const lineItems: LineItem[] = [
      { description: `MeetIQ usage — ${fmtInt(billed)} minutes @ ₹${prices.meetiq.ratePerMinute}/minute`, qty: billed, rate: prices.meetiq.ratePerMinute, amount: billed * prices.meetiq.ratePerMinute, unit: 'Minutes' }
    ];
    if (withHardware) {
      const q = Math.max(1, Math.round(num(hwQty)) || 1);
      const p = prices.meetiq.hardwarePrice;
      lineItems.push({ description: `${MEETIQ.hardware.label}`, qty: q, rate: p, amount: p * q, unit: 'Nos' });
      lineItems.push({ description: `Free MeetIQ minutes with hardware (${fmtInt(MEETIQ.hardware.freeMinutes)} per unit)`, qty: MEETIQ.hardware.freeMinutes * q, rate: 0, amount: 0, unit: 'Minutes' });
    }
    const subtotal = lineItems.reduce((s, l) => s + l.amount, 0);
    const free = withHardware ? MEETIQ.hardware.freeMinutes * Math.max(1, Math.round(num(hwQty)) || 1) : 0;
    return {
      label: `MeetIQ — ${fmtInt(billed)} minutes${withHardware ? ' + hardware' : ''}`,
      domainKey: 'ai',
      lineItems,
      subtotal,
      summary: [
        { label: 'Paid minutes', value: fmtInt(billed) },
        { label: 'Total minutes', value: fmtInt(billed + free) },
        { label: 'Subtotal', value: formatMoney(subtotal) }
      ]
    };
  }, [minutes, withHardware, hwQty, prices]);

  useEffect(() => {
    if (active) onResultChange(result);
  }, [active, result, onResultChange]);

  return (
    <section className={`${styles.sectionPanel} ${active ? '' : styles.hidden}`}>
      <h2 className={styles.h2}>MeetIQ Estimator</h2>
      <p className={styles.small}>₹{prices.meetiq.ratePerMinute} per minute. At least {fmtInt(MEETIQ.minMinutes)} minutes must be bought; more is fine. Hardware is optional and comes with {fmtInt(MEETIQ.hardware.freeMinutes)} free minutes.</p>
      <div className={`${styles.row} ${styles.columns}`}>
        <MinutesField id="meetiqMinutes" value={minutes} onChange={setMinutes} min={MEETIQ.minMinutes} />
      </div>
      <label className={styles.small}>
        <input type="checkbox" checked={withHardware} onChange={(e) => setWithHardware(e.target.checked)} /> Add {MEETIQ.hardware.label} — {formatMoney(prices.meetiq.hardwarePrice)} (optional — includes {fmtInt(MEETIQ.hardware.freeMinutes)} free minutes)
      </label>
      {withHardware && (
        <div className={`${styles.row} ${styles.columns}`}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="meetiqHwQty">Hardware quantity</label>
            <input id="meetiqHwQty" type="number" min={1} className={styles.formControl} value={hwQty} onFocus={selectAllOnFocus} onChange={(e) => setHwQty(e.target.value)} />
          </div>
          <div className={styles.field}>
            <span className={styles.label}>Hardware price</span>
            <span className={styles.small}>{formatMoney(prices.meetiq.hardwarePrice)} per unit (fixed)</span>
          </div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// NTalk (callbot) — per minute, min 5,000 minutes + one-time bot development.
// ---------------------------------------------------------------------------
export function NtalkEstimator(props: EstimatorProps) {
  const prices = useFixedPrices('services');
  return prices ? <NtalkEstimatorPriced {...props} prices={prices} /> : <PricesMissing active={props.active} />;
}

function NtalkEstimatorPriced({ active, onResultChange, prices }: EstimatorProps & { prices: ServicePrices }) {
  const [minutes, setMinutes] = useEstimatorState('ntalk.minutes', String(NTALK.minMinutes));

  const result = useMemo<DomainResult>(() => {
    const billed = billedMinutes(num(minutes), NTALK.minMinutes);
    const lineItems: LineItem[] = [
      { description: 'NTalk AI callbot development (one-time)', qty: 1, rate: prices.ntalk.botDevelopmentCost, amount: prices.ntalk.botDevelopmentCost, unit: 'Nos' },
      { description: `NTalk callbot usage — ${fmtInt(billed)} minutes @ ₹${prices.ntalk.ratePerMinute}/minute`, qty: billed, rate: prices.ntalk.ratePerMinute, amount: billed * prices.ntalk.ratePerMinute, unit: 'Minutes' }
    ];
    const subtotal = lineItems.reduce((s, l) => s + l.amount, 0);
    return {
      label: `NTalk Callbot — ${fmtInt(billed)} minutes`,
      domainKey: 'ai',
      lineItems,
      subtotal,
      summary: [
        { label: 'Minutes', value: fmtInt(billed) },
        { label: 'Subtotal', value: formatMoney(subtotal) }
      ]
    };
  }, [minutes, prices]);

  useEffect(() => {
    if (active) onResultChange(result);
  }, [active, result, onResultChange]);

  return (
    <section className={`${styles.sectionPanel} ${active ? '' : styles.hidden}`}>
      <h2 className={styles.h2}>NTalk (Callbot) Estimator</h2>
      <p className={styles.small}>₹{prices.ntalk.ratePerMinute} per minute, at least {fmtInt(NTALK.minMinutes)} minutes (more is fine), plus a one-time AI bot development charge of {formatMoney(prices.ntalk.botDevelopmentCost)}.</p>
      <div className={`${styles.row} ${styles.columns}`}>
        <MinutesField id="ntalkMinutes" value={minutes} onChange={setMinutes} min={NTALK.minMinutes} />
      </div>
    </section>
  );
}
