'use client';

import { FormEvent, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { ALL_MODULES, MODULE_GROUPS, type ModuleKey } from '@/lib/plans';
import { DEFAULT_PRICING_MODEL, marginOnCost, quotePrice, validatePricingModel, type PricingModel } from '@/lib/platform/pricingShared';
import type { MeasuredCostBasis } from '@/lib/platform/pricing';
import { useToast } from '@/components/ui/ToastProvider';
import styles from './platform.module.css';

// Platform → Plans → Pricing model. Prices = max cost × (1 + margin), where the
// max cost grows with employees and with the number of features.

type ScalarKey = 'marginPct' | 'expectedOrganizations' | 'perEmployeeInr' | 'featurePerEmployeeInr' | 'yearlyMonths' | 'roundTo';
type LineKey = 'platformCosts' | 'orgCosts';
type DraftLine = { name: string; monthlyInr: string };
type Draft = Record<ScalarKey, string> & Record<LineKey, DraftLine[]> & { featureCosts: Partial<Record<ModuleKey, string>> };

const toLines = (lines: PricingModel['platformCosts']): DraftLine[] => lines.map((l) => ({ name: l.name, monthlyInr: String(l.monthlyInr) }));

const toDraft = (m: PricingModel): Draft => ({
  marginPct: String(m.marginPct),
  expectedOrganizations: String(m.expectedOrganizations),
  platformCosts: toLines(m.platformCosts),
  orgCosts: toLines(m.orgCosts),
  perEmployeeInr: String(m.perEmployeeInr),
  featurePerEmployeeInr: String(m.featurePerEmployeeInr),
  yearlyMonths: String(m.yearlyMonths),
  roundTo: String(m.roundTo),
  featureCosts: Object.fromEntries(Object.entries(m.featureCosts).map(([k, v]) => [k, String(v)]))
});

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const inr2 = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const GRID_EMPLOYEES = [10, 25, 50, 100, 200];
const GRID_FEATURES = [5, 10, 15, ALL_MODULES.length];

export interface PlanForPricing {
  id: string;
  name: string;
  includedUsers: number | null;
  modules: ModuleKey[];
  priceMonthly: number | null;
}

const FIELDS: { key: ScalarKey; label: string; hint: string }[] = [
  { key: 'marginPct', label: 'Margin on max cost, %', hint: '100% = price is double the max cost.' },
  { key: 'perEmployeeInr', label: 'Cost per employee, ₹ / month', hint: 'Each person’s data, files, emails and AI use — before any feature.' },
  { key: 'featurePerEmployeeInr', label: 'Cost per feature, ₹ per employee / month', hint: 'Added for each feature a plan includes. Heavier features can have their own figure below.' },
  { key: 'yearlyMonths', label: 'Months charged for a year', hint: '10 = two months free on a yearly plan.' },
  { key: 'roundTo', label: 'Round prices up to, ₹', hint: '1 = whole rupees, so the price stays at exactly the margin. A bigger step (e.g. 100) rounds ₹1,520 up to ₹1,600 and adds to the margin.' }
];

export default function PricingModelForm({
  initial,
  measured,
  plans,
  canEdit
}: {
  initial: PricingModel;
  measured: MeasuredCostBasis | null;
  plans: PlanForPricing[];
  canEdit: boolean;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>(() => toDraft(initial));
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // The live model (falls back to the defaults for a field that is mid-edit).
  const check = useMemo(() => validatePricingModel(draft), [draft]);
  const model: PricingModel = check.ok ? check.model : initial;

  const set = (key: ScalarKey) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const setLine = (key: LineKey, i: number, patch: Partial<DraftLine>) =>
    setDraft((d) => ({ ...d, [key]: d[key].map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const addLine = (key: LineKey) => setDraft((d) => ({ ...d, [key]: [...d[key], { name: '', monthlyInr: '' }] }));
  const removeLine = (key: LineKey, i: number) => setDraft((d) => ({ ...d, [key]: d[key].filter((_, j) => j !== i) }));
  const lineTotal = (lines: DraftLine[]) => lines.reduce((n, l) => n + (Number(l.monthlyInr) || 0), 0);
  const platformTotal = lineTotal(draft.platformCosts);
  const orgTotal = lineTotal(draft.orgCosts);
  const orgs = Math.max(1, Number(draft.expectedOrganizations) || 1);
  const setFeature = (key: ModuleKey, value: string) => setDraft((d) => ({ ...d, featureCosts: { ...d.featureCosts, [key]: value } }));

  function useMeasured() {
    if (!measured) return;
    // Measured data / files / email per employee, plus ₹2 kept for AI use (none recorded yet).
    setDraft((d) => ({ ...d, perEmployeeInr: String(Math.round((measured.perEmployeeInr + 2) * 100) / 100) }));
    toast.success('Cost per employee filled from measured usage (+ ₹2 for AI) — review and save.');
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!check.ok) {
      setErrors(check.errors);
      toast.error(Object.values(check.errors)[0]);
      return;
    }
    setBusy(true);
    setErrors({});
    const response = await fetch('/api/platform/pricing', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: check.model })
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
        <div className={styles.section}>How a price is worked out</div>
        <p className={`${styles.hint} ${styles.fieldWide}`} style={{ margin: 0, fontSize: 13 }}>
          <strong>Max cost</strong> = fixed cost per organization (its share of every platform bill + its own support) + employees × cost per employee + employees × cost of each included feature.
          {' '}<strong>Price</strong> = max cost + {model.marginPct}% margin{model.marginPct === 100 ? ' (double the cost)' : ''}.
        </p>

        {measured && (
          <div className={`${styles.fieldWide} ${styles.measuredBox}`}>
            <div>
              <strong>Measured in {measured.label}</strong> (max cost rates, {measured.organizations} organizations, {measured.employees} employees)
              <div className={styles.hint}>
                Server bill per organization today {inr2(measured.orgBaseInr)} · data, files &amp; email per employee {inr2(measured.perEmployeeInr)} · all-in per employee {inr2(measured.allInPerEmployeeInr)}
              </div>
            </div>
            {canEdit && <button type="button" className={styles.secondary} onClick={useMeasured}>Use measured costs</button>}
          </div>
        )}

        <div className={styles.section}>Cost sheet — everything we pay each month</div>
        {(['platformCosts', 'orgCosts'] as const).map((key) => (
          <div key={key} className={`${styles.field} ${styles.fieldWide}`}>
            <label>{key === 'platformCosts' ? 'Platform costs (shared by all paying organizations)' : 'Costs of each organization'}</label>
            <div className={styles.costSheet}>
              {draft[key].map((l, i) => (
                <div key={i} className={styles.costSheetRow}>
                  <input value={l.name} onChange={(e) => setLine(key, i, { name: e.target.value })} disabled={!canEdit} placeholder="What it is" aria-label="Cost name" aria-invalid={errors[`${key}.${i}`] ? true : undefined} />
                  <input inputMode="decimal" value={l.monthlyInr} onChange={(e) => setLine(key, i, { monthlyInr: e.target.value })} disabled={!canEdit} placeholder="₹ / month" aria-label={`${l.name || 'Cost'} per month`} />
                  {canEdit && (
                    <button type="button" className={`${styles.iconBtn} ${styles.iconBtnDanger}`} onClick={() => removeLine(key, i)} aria-label={`Remove ${l.name || 'cost'}`} title="Remove">
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              ))}
              <div className={styles.costSheetFoot}>
                {canEdit ? (
                  <button type="button" className={styles.smallBtn} onClick={() => addLine(key)}><Plus size={14} /> Add cost</button>
                ) : <span />}
                <strong>Total {inr(key === 'platformCosts' ? platformTotal : orgTotal)} / month</strong>
              </div>
            </div>
          </div>
        ))}
        <div className={styles.field}>
          <label htmlFor="pm-expectedOrganizations">Paying organizations sharing the platform costs</label>
          <input id="pm-expectedOrganizations" inputMode="numeric" value={draft.expectedOrganizations} onChange={set('expectedOrganizations')} disabled={!canEdit} aria-invalid={errors.expectedOrganizations ? true : undefined} />
          <span className={styles.hint}>{errors.expectedOrganizations || 'How many you expect to have paying. Fewer organizations = a bigger share each.'}</span>
        </div>
        <div className={styles.field}>
          <label>Fixed cost per organization, ₹ / month</label>
          <div className={styles.computedValue}>{inr2(platformTotal / orgs + orgTotal)}</div>
          <span className={styles.hint}>{inr(platformTotal)} ÷ {orgs} organizations = {inr2(platformTotal / orgs)}, + {inr(orgTotal)} of its own.</span>
        </div>

        <div className={styles.section}>Usage costs and pricing</div>
        {FIELDS.map((f) => (
          <div key={f.key} className={styles.field}>
            <label htmlFor={`pm-${f.key}`}>{f.label}</label>
            <input id={`pm-${f.key}`} inputMode="decimal" value={draft[f.key]} onChange={set(f.key)} disabled={!canEdit} aria-invalid={errors[f.key] ? true : undefined} />
            <span className={styles.hint}>{errors[f.key] || f.hint}</span>
          </div>
        ))}

        <div className={styles.section}>Cost of each feature, ₹ per employee / month</div>
        <p className={`${styles.hint} ${styles.fieldWide}`} style={{ margin: 0 }}>
          Empty = the cost per feature above ({inr2(model.featurePerEmployeeInr)}). Give heavier features (AI, files, emails) a higher figure.
        </p>
        {MODULE_GROUPS.map((g) => (
          <div key={g.title} className={`${styles.field} ${styles.fieldWide}`}>
            <label>{g.title}</label>
            <div className={styles.featureCostGrid}>
              {g.modules.map((m) => (
                <label key={m.key} className={styles.featureCost}>
                  <span>{m.name}</span>
                  <input
                    inputMode="decimal"
                    value={draft.featureCosts[m.key] ?? ''}
                    placeholder={String(model.featurePerEmployeeInr)}
                    onChange={(e) => setFeature(m.key, e.target.value)}
                    disabled={!canEdit}
                    aria-label={`${m.name} cost per employee`}
                    aria-invalid={errors[`featureCosts.${m.key}`] ? true : undefined}
                  />
                </label>
              ))}
            </div>
          </div>
        ))}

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
        <div className={styles.section}>Price grid — monthly price by employees and features</div>
        <p className={styles.hint} style={{ padding: '0 16px' }}>Max cost × (1 + {model.marginPct}%), rounded up. Features are counted in the order of the feature list.</p>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Employees</th>
              {GRID_FEATURES.map((f) => <th key={f} className={styles.num}>{f === ALL_MODULES.length ? `All ${f} features` : `${f} features`}</th>)}
            </tr>
          </thead>
          <tbody>
            {GRID_EMPLOYEES.map((e) => (
              <tr key={e}>
                <td><strong>{e}</strong></td>
                {GRID_FEATURES.map((f) => {
                  const q = quotePrice(model, { employees: e, modules: ALL_MODULES.slice(0, f).map((m) => m.key) });
                  return (
                    <td key={f} className={styles.num}>
                      <strong>{inr(q.priceMonthly)}</strong>
                      <div className={styles.muted}>cost {inr(q.maxCost)}</div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className={styles.card}>
        <div className={styles.section}>Your plans at this pricing</div>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Plan</th>
              <th className={styles.num}>Employees</th>
              <th className={styles.num}>Features</th>
              <th className={styles.num}>Max cost</th>
              <th className={styles.num}>Cost-based price</th>
              <th className={styles.num}>Current price</th>
              <th className={styles.num}>Margin now</th>
            </tr>
          </thead>
          <tbody>
            {plans.map((p) => {
              if (p.includedUsers === null) {
                return (
                  <tr key={p.id}>
                    <td><strong>{p.name}</strong></td>
                    <td className={styles.num}>Unlimited</td>
                    <td className={styles.num}>{p.modules.length}</td>
                    <td className={styles.num} colSpan={4}><span className={styles.muted}>Set a number of employees on the plan to price it.</span></td>
                  </tr>
                );
              }
              const q = quotePrice(model, { employees: p.includedUsers, modules: p.modules });
              const m = p.priceMonthly === null ? null : marginOnCost(p.priceMonthly, q.maxCost);
              return (
                <tr key={p.id}>
                  <td><strong>{p.name}</strong></td>
                  <td className={styles.num}>{p.includedUsers}</td>
                  <td className={styles.num}>{p.modules.length}</td>
                  <td className={styles.num}>{inr(q.maxCost)}</td>
                  <td className={styles.num}><strong>{inr(q.priceMonthly)}</strong></td>
                  <td className={styles.num}>{p.priceMonthly === null ? 'Quoted' : inr(p.priceMonthly)}</td>
                  <td className={`${styles.num} ${m !== null && m < model.marginPct ? styles.negative : ''}`}>{m === null ? '—' : `${Math.round(m)}%`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className={styles.hint} style={{ padding: '4px 16px 12px' }}>Open a plan to use its cost-based price. “Margin now” is shown in red when it is below {model.marginPct}%.</p>
      </section>
    </div>
  );
}
