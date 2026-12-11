'use client';

import { useEffect, useMemo, useState } from 'react';
import { formatMoney } from '@/lib/format';
import { selectAllOnFocus } from '@/lib/numberInputHelpers';
import { DomainResult, LineItem } from '@/lib/types';
import type { Plan } from '@/lib/plans';
import { MEETIQ, NTALK, billedMinutes } from '@/lib/data/aiServices';
import styles from '../calculator.module.css';
import Select from '../ui/Select';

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
  const [planId, setPlanId] = useState('');
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('yearly');
  const [periods, setPeriods] = useState('1');
  const [users, setUsers] = useState('');
  const [customPrice, setCustomPrice] = useState('');

  useEffect(() => {
    fetch('/api/quotation/matrixiq-plans')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((list: Plan[]) => {
        setPlans(list);
        const pick = list.find((p) => p.featured) ?? list[0];
        if (pick) setPlanId(pick.id);
      })
      .catch(() => setLoadError('Could not load MatrixIQ plans. Refresh to try again.'));
  }, []);

  const plan = plans.find((p) => p.id === planId);
  const quoted = plan ? (cycle === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice) === null : false;

  const result = useMemo<DomainResult | null>(() => {
    if (!plan) return null;
    const n = Math.max(1, Math.round(num(periods)) || 1);
    const unit = cycle === 'yearly' ? 'Year' : 'Month';
    const base = quoted ? num(customPrice) : (cycle === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice) ?? 0;
    const lineItems: LineItem[] = [
      { description: `MatrixIQ ${plan.name} plan — ${plan.tagline}${plan.includedUsers !== null ? ` (${plan.includedUsers} users included)` : ' (unlimited users)'}`, qty: n, rate: base, amount: base * n, unit }
    ];
    const wanted = Math.round(num(users));
    const extra = plan.includedUsers !== null && plan.extraUserPrice ? Math.max(0, wanted - plan.includedUsers) : 0;
    if (extra > 0 && plan.extraUserPrice) {
      const months = cycle === 'yearly' ? 12 * n : n;
      lineItems.push({ description: `Additional users × ${extra} (₹${plan.extraUserPrice}/user/month × ${months} months)`, qty: extra, rate: plan.extraUserPrice * months, amount: plan.extraUserPrice * months * extra, unit: 'Users' });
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
  }, [plan, cycle, periods, users, customPrice, quoted]);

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
                <label className={styles.label} htmlFor="miqCustom">Agreed price per {cycle === 'yearly' ? 'year' : 'month'} (₹)</label>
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
// MeetIQ — ₹3/min, min 5,000 minutes; optional NT-MIQ-2802 hardware with
// 5,000 free minutes.
// ---------------------------------------------------------------------------
export function MeetIqEstimator({ active, onResultChange }: EstimatorProps) {
  const [minutes, setMinutes] = useState(String(MEETIQ.minMinutes));
  const [withHardware, setWithHardware] = useState(false);
  const [hwQty, setHwQty] = useState('1');

  const result = useMemo<DomainResult>(() => {
    const billed = billedMinutes(num(minutes), MEETIQ.minMinutes);
    const lineItems: LineItem[] = [
      { description: `MeetIQ usage — ${fmtInt(billed)} minutes @ ₹${MEETIQ.ratePerMinute}/minute`, qty: billed, rate: MEETIQ.ratePerMinute, amount: billed * MEETIQ.ratePerMinute, unit: 'Minutes' }
    ];
    if (withHardware) {
      const q = Math.max(1, Math.round(num(hwQty)) || 1);
      const p = MEETIQ.hardware.price;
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
  }, [minutes, withHardware, hwQty]);

  useEffect(() => {
    if (active) onResultChange(result);
  }, [active, result, onResultChange]);

  return (
    <section className={`${styles.sectionPanel} ${active ? '' : styles.hidden}`}>
      <h2 className={styles.h2}>MeetIQ Estimator</h2>
      <p className={styles.small}>₹{MEETIQ.ratePerMinute} per minute. At least {fmtInt(MEETIQ.minMinutes)} minutes must be bought; more is fine. Hardware is optional and comes with {fmtInt(MEETIQ.hardware.freeMinutes)} free minutes.</p>
      <div className={`${styles.row} ${styles.columns}`}>
        <MinutesField id="meetiqMinutes" value={minutes} onChange={setMinutes} min={MEETIQ.minMinutes} />
      </div>
      <label className={styles.small}>
        <input type="checkbox" checked={withHardware} onChange={(e) => setWithHardware(e.target.checked)} /> Add {MEETIQ.hardware.label} — {formatMoney(MEETIQ.hardware.price)} (optional — includes {fmtInt(MEETIQ.hardware.freeMinutes)} free minutes)
      </label>
      {withHardware && (
        <div className={`${styles.row} ${styles.columns}`}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="meetiqHwQty">Hardware quantity</label>
            <input id="meetiqHwQty" type="number" min={1} className={styles.formControl} value={hwQty} onFocus={selectAllOnFocus} onChange={(e) => setHwQty(e.target.value)} />
          </div>
          <div className={styles.field}>
            <span className={styles.label}>Hardware price</span>
            <span className={styles.small}>{formatMoney(MEETIQ.hardware.price)} per unit (fixed)</span>
          </div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// NTalk (callbot) — ₹7/min, min 5,000 minutes + one-time ₹15,000 bot development.
// ---------------------------------------------------------------------------
export function NtalkEstimator({ active, onResultChange }: EstimatorProps) {
  const [minutes, setMinutes] = useState(String(NTALK.minMinutes));

  const result = useMemo<DomainResult>(() => {
    const billed = billedMinutes(num(minutes), NTALK.minMinutes);
    const lineItems: LineItem[] = [
      { description: 'NTalk AI callbot development (one-time)', qty: 1, rate: NTALK.botDevelopmentCost, amount: NTALK.botDevelopmentCost, unit: 'Nos' },
      { description: `NTalk callbot usage — ${fmtInt(billed)} minutes @ ₹${NTALK.ratePerMinute}/minute`, qty: billed, rate: NTALK.ratePerMinute, amount: billed * NTALK.ratePerMinute, unit: 'Minutes' }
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
  }, [minutes]);

  useEffect(() => {
    if (active) onResultChange(result);
  }, [active, result, onResultChange]);

  return (
    <section className={`${styles.sectionPanel} ${active ? '' : styles.hidden}`}>
      <h2 className={styles.h2}>NTalk (Callbot) Estimator</h2>
      <p className={styles.small}>₹{NTALK.ratePerMinute} per minute, at least {fmtInt(NTALK.minMinutes)} minutes (more is fine), plus a one-time AI bot development charge of {formatMoney(NTALK.botDevelopmentCost)}.</p>
      <div className={`${styles.row} ${styles.columns}`}>
        <MinutesField id="ntalkMinutes" value={minutes} onChange={setMinutes} min={NTALK.minMinutes} />
      </div>
    </section>
  );
}
