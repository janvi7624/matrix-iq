'use client';

import { FormEvent, useMemo, useState } from 'react';
import { MODULE_GROUPS, type ModuleKey } from '@/lib/plans';
import { DEFAULT_PRICING_MODEL, SMALLEST_PLAN, marginOnCost, quotePrice, validatePricingModel, type PricingModel } from '@/lib/platform/pricingShared';
import type { MeasuredCostBasis } from '@/lib/platform/pricing';
import { useToast } from '@/components/ui/ToastProvider';
import ApplyCostPricesButton from './ApplyCostPricesButton';
import styles from './platform.module.css';

// Platform → Plans → Pricing model. Our cost of an organization:
//   features × cost per feature + employees × cost per employee + GB × cost per GB
// and the margin on top. Feature PRICES are set in Platform → Add-ons.

type ScalarKey = 'featureMonthlyInr' | 'perEmployeeInr' | 'storagePerGbInr' | 'marginPct';
type Draft = Record<ScalarKey, string> & { featureCosts: Partial<Record<ModuleKey, string>> };

const toDraft = (m: PricingModel): Draft => ({
  featureMonthlyInr: String(m.featureMonthlyInr),
  perEmployeeInr: String(m.perEmployeeInr),
  storagePerGbInr: String(m.storagePerGbInr),
  marginPct: String(m.marginPct),
  featureCosts: Object.fromEntries(Object.entries(m.featureCosts).map(([k, v]) => [k, String(v)]))
});

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const inr2 = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export interface PlanForPricing {
  id: string;
  name: string;
  includedUsers: number | null;
  modules: ModuleKey[];
  priceMonthly: number | null;
  storageGb: number | null;
}

export interface FeaturePrice {
  key: string;
  name: string;
  price: number;
}

const FIELDS: { key: ScalarKey; label: string; hint: string }[] = [
  { key: 'featureMonthlyInr', label: 'Cost per feature, ₹ / month', hint: 'Its development, maintenance and running, for one organization.' },
  { key: 'perEmployeeInr', label: 'Cost per employee, ₹ / month', hint: 'Server, data, email and support for one person.' },
  { key: 'storagePerGbInr', label: 'Storage cost, ₹ per GB / month', hint: 'File storage (S3).' },
  { key: 'marginPct', label: 'Margin, %', hint: '100 = price is double our cost.' }
];

export default function PricingModelForm({
  initial,
  measured,
  plans,
  featurePrices,
  canEdit
}: {
  initial: PricingModel;
  measured: MeasuredCostBasis | null;
  plans: PlanForPricing[];
  /** Feature add-on prices (Platform → Add-ons). */
  featurePrices: FeaturePrice[];
  canEdit: boolean;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>(() => toDraft(initial));
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Storage per plan, months per year and rounding travel with the draft unchanged.
  const check = useMemo(
    () => validatePricingModel({ ...draft, storageGb: initial.storageGb, yearlyMonths: initial.yearlyMonths, roundTo: initial.roundTo }),
    [draft, initial.storageGb, initial.yearlyMonths, initial.roundTo]
  );
  const model: PricingModel = check.ok ? check.model : initial;

  const set = (key: ScalarKey) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const setFeature = (key: ModuleKey, value: string) => setDraft((d) => ({ ...d, featureCosts: { ...d.featureCosts, [key]: value } }));
  // Features with their own cost (different from the cost per feature).
  const ownCosts = Object.values(draft.featureCosts).filter((v) => v !== undefined && v.trim() !== '' && Number(v) !== Number(draft.featureMonthlyInr)).length;

  // The smallest plan: the three cheapest features, 15 employees, 10 GB.
  const cheapest = [...featurePrices].sort((a, b) => a.price - b.price).slice(0, SMALLEST_PLAN.features);
  const smallest = quotePrice(model, { employees: SMALLEST_PLAN.employees, modules: cheapest.map((f) => f.key as ModuleKey), storageGb: SMALLEST_PLAN.storageGb });
  const cheapestPrice = cheapest.reduce((n, f) => n + f.price, 0);
  const cheapestMargin = marginOnCost(cheapestPrice, smallest.maxCost);

  function useMeasured() {
    if (!measured) return;
    setDraft((d) => ({ ...d, perEmployeeInr: String(Math.ceil(measured.allInPerEmployeeInr)) }));
    toast.success('Cost per employee filled from last month’s measured cost. Review and save.');
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!check.ok) {
      setErrors(check.errors);
      toast.error(Object.values(check.errors)[0]);
      return;
    }
    // Keep only the features whose cost differs, so the rest follow the cost per feature.
    const featureCosts = Object.fromEntries(Object.entries(check.model.featureCosts).filter(([, v]) => v !== check.model.featureMonthlyInr));
    setBusy(true);
    setErrors({});
    const response = await fetch('/api/platform/pricing', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: { ...check.model, featureCosts } })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setErrors(data?.errors || {});
      toast.error(data?.error || 'Could not save the pricing model.');
      return;
    }
    setDraft(toDraft(data.model));
    toast.success('Pricing model saved.');
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <form className={`${styles.card} ${styles.form}`} onSubmit={save} noValidate>
        <div className={styles.section}>Our cost</div>
        <p className={`${styles.hint} ${styles.fieldWide}`} style={{ margin: 0, fontSize: 13 }}>
          <strong>Cost</strong> = features × cost per feature + employees × cost per employee + storage GB × cost per GB.{' '}
          <strong>Price</strong> = cost + {model.marginPct}% margin. Feature prices are set in Add-ons.
        </p>
        {FIELDS.map((f) => (
          <div key={f.key} className={styles.field}>
            <label htmlFor={`pm-${f.key}`}>{f.label}</label>
            <input id={`pm-${f.key}`} inputMode="decimal" value={draft[f.key]} onChange={set(f.key)} disabled={!canEdit} aria-invalid={errors[f.key] ? true : undefined} />
            <span className={styles.hint}>
              {errors[f.key] || f.hint}
              {f.key === 'perEmployeeInr' && measured && (
                <>
                  {' '}Measured in {measured.label}: {inr2(measured.allInPerEmployeeInr)}.{' '}
                  {canEdit && <button type="button" className={styles.smallBtn} onClick={useMeasured}>Use it</button>}
                </>
              )}
            </span>
          </div>
        ))}

        <details className={styles.fieldWide}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
            Cost of each feature{' '}
            <span className={styles.muted} style={{ fontWeight: 400 }}>
              {ownCosts ? `(${ownCosts} with their own cost)` : `(all ${inr2(model.featureMonthlyInr)} / month)`}
            </span>
          </summary>
          <p className={styles.hint} style={{ margin: '8px 0' }}>₹ per month. Give features that took longer to build or cost more to run a higher figure.</p>
          {MODULE_GROUPS.map((g) => (
            <div key={g.title} className={styles.field} style={{ marginBottom: 10 }}>
              <label>{g.title}</label>
              <div className={styles.featureCostGrid}>
                {g.modules.map((m) => (
                  <label key={m.key} className={styles.featureCost}>
                    <span>{m.name}</span>
                    <input
                      inputMode="decimal"
                      value={draft.featureCosts[m.key] ?? draft.featureMonthlyInr}
                      onChange={(e) => setFeature(m.key, e.target.value)}
                      disabled={!canEdit}
                      aria-label={`${m.name} cost per month`}
                      aria-invalid={errors[`featureCosts.${m.key}`] ? true : undefined}
                    />
                  </label>
                ))}
              </div>
            </div>
          ))}
          {canEdit && ownCosts > 0 && (
            <button type="button" className={styles.smallBtn} onClick={() => setDraft((d) => ({ ...d, featureCosts: {} }))}>Use the cost per feature for all</button>
          )}
        </details>

        <div className={styles.actions}>
          {canEdit && (
            <>
              <button type="button" className={styles.secondary} onClick={() => setDraft(toDraft(DEFAULT_PRICING_MODEL))} disabled={busy}>Reset to defaults</button>
              <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save pricing model'}</button>
            </>
          )}
        </div>
      </form>

      <section className={styles.card}>
        <div className={styles.section}>
          Smallest plan: {SMALLEST_PLAN.features} features, {SMALLEST_PLAN.employees} employees, {SMALLEST_PLAN.storageGb} GB
        </div>
        <table className={styles.table}>
          <tbody>
            {smallest.lines.map((l) => (
              <tr key={l.key}>
                <td>{l.name}</td>
                <td className={styles.num}>{inr(l.cost)}</td>
              </tr>
            ))}
            <tr><td>{smallest.employees} employees × {inr2(model.perEmployeeInr)}</td><td className={styles.num}>{inr(smallest.employeeCost)}</td></tr>
            <tr><td>{smallest.storageGb} GB × {inr2(model.storagePerGbInr)}</td><td className={styles.num}>{inr(smallest.storageCost)}</td></tr>
            <tr><td><strong>Our cost / month</strong></td><td className={styles.num}><strong>{inr(smallest.maxCost)}</strong></td></tr>
            <tr><td>Minimum price at {model.marginPct}% margin</td><td className={styles.num}><strong>{inr(smallest.priceMonthly)}</strong></td></tr>
            {cheapest.length === SMALLEST_PLAN.features && (
              <tr>
                <td>
                  Price of these features ({cheapest.map((f) => `${f.name} ${inr(f.price)}`).join(' + ')})
                </td>
                <td className={`${styles.num} ${cheapestMargin !== null && cheapestMargin < model.marginPct ? styles.negative : ''}`}>
                  <strong>{inr(cheapestPrice)}</strong>
                  {cheapestMargin !== null && <div className={styles.muted}>{Math.round(cheapestMargin)}% margin</div>}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <p className={styles.hint} style={{ padding: '4px 16px 12px' }}>The three cheapest features at their Add-ons prices.</p>
      </section>

      <section className={styles.card}>
        <div className={styles.section}>Your plans against this cost</div>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Plan</th>
              <th className={styles.num}>Features</th>
              <th className={styles.num}>Employees</th>
              <th className={styles.num}>Storage</th>
              <th className={styles.num}>Our cost</th>
              <th className={styles.num}>Price</th>
              <th className={styles.num}>Margin</th>
            </tr>
          </thead>
          <tbody>
            {plans.map((p) => {
              if (p.includedUsers === null) {
                return (
                  <tr key={p.id}>
                    <td><strong>{p.name}</strong></td>
                    <td className={styles.num}>{p.modules.length}</td>
                    <td className={styles.num}>Unlimited</td>
                    <td className={styles.num} colSpan={4}><span className={styles.muted}>Quoted per customer</span></td>
                  </tr>
                );
              }
              const q = quotePrice(model, { employees: p.includedUsers, modules: p.modules, storageGb: p.storageGb });
              const m = p.priceMonthly === null ? null : marginOnCost(p.priceMonthly, q.maxCost);
              return (
                <tr key={p.id}>
                  <td><strong>{p.name}</strong></td>
                  <td className={styles.num}>{p.modules.length}</td>
                  <td className={styles.num}>{p.includedUsers}</td>
                  <td className={styles.num}>{q.storageGb} GB</td>
                  <td className={styles.num}>
                    {inr(q.maxCost)}
                    <div className={styles.muted}>{inr(q.featureCost)} + {inr(q.employeeCost)} + {inr(q.storageCost)}</div>
                  </td>
                  <td className={styles.num}><strong>{p.priceMonthly === null ? 'Quoted' : inr(p.priceMonthly)}</strong></td>
                  <td className={`${styles.num} ${m !== null && m < model.marginPct ? styles.negative : ''}`}>{m === null ? '—' : `${Math.round(m)}%`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '8px 16px 14px' }}>
          <span className={styles.hint}>Our cost = features + employees + storage. Margin is red when it is below {model.marginPct}%.</span>
          {canEdit && <ApplyCostPricesButton marginPct={model.marginPct} />}
        </div>
      </section>
    </div>
  );
}
