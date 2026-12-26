'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Trash2 } from 'lucide-react';
import { useToast } from '@/components/ui/ToastProvider';
import { DEFAULT_PRICING_RULES, formatRupees, tierMultiplier, type PricingRules } from '@/lib/platform/subscriptionPricing';
import styles from './platform.module.css';

// Platform → Plans → Billing rules: the add-on employee multipliers and the
// annual discount. Saved rules apply to new subscriptions and renewals; an
// organization keeps the rules locked with its prices until renewed.

interface TierRow {
  upTo: string;
  multiplier: string;
}

export default function BillingRulesForm({ initial, canEdit, gstRate }: { initial: PricingRules; canEdit: boolean; gstRate: number }) {
  const router = useRouter();
  const toast = useToast();
  const [tiers, setTiers] = useState<TierRow[]>(initial.tiers.map((t) => ({ upTo: String(t.upTo), multiplier: String(t.multiplier) })));
  const [annual, setAnnual] = useState(String(initial.annualDiscountPct));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sample, setSample] = useState({ base: '999', employees: '120' });

  const parsed = { tiers: tiers.map((t) => ({ upTo: Number(t.upTo), multiplier: Number(t.multiplier) })), annualDiscountPct: Number(annual) || 0 };
  const sampleTier = tierMultiplier(parsed.tiers.filter((t) => t.upTo > 0 && t.multiplier > 0), Math.max(1, Number(sample.employees) || 1));
  const disabled = !canEdit || busy;

  const setTier = (i: number, key: keyof TierRow, value: string) => setTiers((rows) => rows.map((r, j) => (j === i ? { ...r, [key]: value } : r)));

  async function save(rules: { tiers: unknown; annualDiscountPct: unknown }) {
    setBusy(true);
    setError('');
    const response = await fetch('/api/platform/pricing-rules', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules }) });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) return setError(data?.error || 'Could not save the billing rules.');
    setTiers(data.rules.tiers.map((t: { upTo: number; multiplier: number }) => ({ upTo: String(t.upTo), multiplier: String(t.multiplier) })));
    setAnnual(String(data.rules.annualDiscountPct));
    toast.success('Billing rules saved. They apply to new subscriptions and renewals.');
    router.refresh();
  }

  return (
    <section className={styles.sectionCard}>
      <div className={styles.form} style={{ padding: 20 }}>
        {error && <div className={`${styles.error} ${styles.fieldWide}`}>{error}</div>}
        <div className={`${styles.section}`}>Add-on employee multipliers</div>
        <p className={`${styles.hint} ${styles.fieldWide}`} style={{ margin: 0 }}>
          A tiered add-on costs its base price × the multiplier for the organization’s active employees. Above the last tier, add-ons are priced by custom quotation.
        </p>
        <div className={styles.fieldWide}>
          <table className={styles.table}>
            <thead><tr><th>Employees from</th><th>Up to</th><th>Multiplier</th>{canEdit && <th aria-label="Remove" />}</tr></thead>
            <tbody>
              {tiers.map((t, i) => (
                <tr key={i}>
                  <td>{i === 0 ? 1 : (Number(tiers[i - 1].upTo) || 0) + 1}</td>
                  <td><input aria-label={`Tier ${i + 1} up to`} inputMode="numeric" value={t.upTo} onChange={(e) => setTier(i, 'upTo', e.target.value)} disabled={disabled} style={{ width: 110 }} /></td>
                  <td><input aria-label={`Tier ${i + 1} multiplier`} inputMode="decimal" value={t.multiplier} onChange={(e) => setTier(i, 'multiplier', e.target.value)} disabled={disabled} style={{ width: 90 }} /> ×</td>
                  {canEdit && (
                    <td className={styles.actionsCell}>
                      <button type="button" className={`${styles.iconBtn} ${styles.iconBtnDanger}`} onClick={() => setTiers((rows) => rows.filter((_, j) => j !== i))} disabled={disabled || tiers.length === 1} aria-label={`Remove tier ${i + 1}`}><Trash2 size={15} /></button>
                    </td>
                  )}
                </tr>
              ))}
              <tr><td>{(Number(tiers[tiers.length - 1]?.upTo) || 0) + 1}+</td><td colSpan={canEdit ? 3 : 2} className={styles.muted}>Custom quotation</td></tr>
            </tbody>
          </table>
          {canEdit && (
            <button type="button" className={styles.smallBtn} style={{ marginTop: 8 }} onClick={() => setTiers((rows) => [...rows, { upTo: String((Number(rows[rows.length - 1]?.upTo) || 0) + 100), multiplier: '' }])} disabled={disabled}>
              <Plus size={14} /> Add tier
            </button>
          )}
        </div>

        <div className={styles.section}>Annual billing</div>
        <div className={styles.field}>
          <label htmlFor="br-annual">Annual discount, %</label>
          <input id="br-annual" inputMode="decimal" value={annual} onChange={(e) => setAnnual(e.target.value)} disabled={disabled} />
          <span className={styles.hint}>Annual payable = monthly subtotal × 12 − this discount + GST ({gstRate}% today, from GST settings).</span>
        </div>

        <div className={styles.quoteBox}>
          <strong>Try it</strong>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className={styles.muted}>Add-on base ₹</span>
            <input aria-label="Sample base price" inputMode="decimal" value={sample.base} onChange={(e) => setSample((s) => ({ ...s, base: e.target.value }))} style={{ width: 90 }} />
            <span className={styles.muted}>for</span>
            <input aria-label="Sample employees" inputMode="numeric" value={sample.employees} onChange={(e) => setSample((s) => ({ ...s, employees: e.target.value }))} style={{ width: 80 }} />
            <span className={styles.muted}>employees</span>
          </div>
          <span>
            {sampleTier.label}: {sampleTier.multiplier === null ? 'custom quotation' : `${formatRupees(Number(sample.base) || 0)} × ${sampleTier.multiplier} = ${formatRupees(Math.round((Number(sample.base) || 0) * sampleTier.multiplier * 100) / 100)} / month`}
          </span>
        </div>

        {canEdit && (
          <div className={styles.fieldWide} style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className={styles.secondary} onClick={() => save(DEFAULT_PRICING_RULES)} disabled={busy}>Reset to defaults</button>
            <button type="button" className={styles.primary} onClick={() => save({ tiers: tiers.map((t) => ({ upTo: t.upTo, multiplier: t.multiplier })), annualDiscountPct: annual })} disabled={busy}>
              {busy ? 'Saving…' : 'Save billing rules'}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
