'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { CostRates } from '@/lib/platform/settings';
import styles from '@/components/platform/platform.module.css';

// "Cost rates" card on /platform/costs. Every rate is a range — a min and a
// max — and the report is worked out with each, so every organization shows a
// minimum and a maximum cost. Owners and admins edit; billing sees the values
// read-only. Saving re-renders the report with the new rates.

export interface CostRateField {
  key: keyof CostRates;
  label: string;
  hint: string;
}

type Side = 'min' | 'max';

export default function CostRatesForm({
  initial,
  initialMin,
  fields,
  canEdit,
  updatedAt,
  updatedBy
}: {
  /** The MAX rates. */
  initial: CostRates;
  initialMin: CostRates;
  fields: CostRateField[];
  canEdit: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}) {
  const router = useRouter();
  const toStrings = (r: CostRates) => Object.fromEntries(fields.map((f) => [f.key, String(r[f.key])]));
  const [values, setValues] = useState<Record<Side, Record<string, string>>>(() => ({ min: toStrings(initialMin), max: toStrings(initial) }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  // A min above its max, caught before saving (the server checks it too).
  const inverted = fields.filter((f) => Number(values.min[f.key]) > Number(values.max[f.key]));

  function set(side: Side, key: string, v: string) {
    setValues((prev) => ({ ...prev, [side]: { ...prev[side], [key]: v } }));
    setSaved(false);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (inverted.length) {
      setError(`${inverted[0].label}: the min can't be more than the max.`);
      return;
    }
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const res = await fetch('/api/platform/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ costRates: { min: values.min, max: values.max } })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not save the cost rates.');
        return;
      }
      setSaved(true);
      router.refresh();
    } catch {
      setError('Could not save the cost rates.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={save}>
      <h2 className={styles.section}>Cost rates</h2>
      <p className={`${styles.hint} ${styles.fieldWide}`}>
        Enter each rate as a range: the <strong>min</strong> is the cheapest it is likely to be, the <strong>max</strong> the most expensive. Every organization’s cost is shown at both.
        {updatedAt ? ` Last changed ${new Date(updatedAt).toLocaleString('en-IN')}${updatedBy ? ` by ${updatedBy}` : ''}.` : ' Never changed (defaults).'}
      </p>
      {fields.map((f) => {
        const bad = inverted.some((x) => x.key === f.key);
        return (
          <div key={f.key} className={styles.field}>
            <label htmlFor={`rate-min-${f.key}`}>{f.label}</label>
            <div className={styles.rangeInputs}>
              {(['min', 'max'] as Side[]).map((side) => (
                <label key={side} className={styles.rangeInput}>
                  <span className={side === 'min' ? styles.rangeTagMin : styles.rangeTagMax}>{side}</span>
                  <input
                    id={`rate-${side}-${f.key}`}
                    type="number"
                    min={0}
                    step="any"
                    inputMode="decimal"
                    value={values[side][f.key] ?? ''}
                    disabled={!canEdit || saving}
                    onChange={(e) => set(side, f.key, e.target.value)}
                    aria-invalid={bad || undefined}
                    aria-label={`${f.label} — ${side}`}
                    required
                  />
                </label>
              ))}
            </div>
            <span className={styles.hint} style={bad ? { color: 'var(--mx-danger)' } : undefined}>{bad ? 'The min is more than the max.' : f.hint}</span>
          </div>
        );
      })}
      {error && <div className={styles.error}>{error}</div>}
      {canEdit ? (
        <div className={styles.actions}>
          {saved && <span className={styles.hint} style={{ alignSelf: 'center' }}>Saved.</span>}
          <button type="submit" className={styles.primary} disabled={saving}>{saving ? 'Saving…' : 'Save rates'}</button>
        </div>
      ) : (
        <p className={`${styles.hint} ${styles.fieldWide}`}>Only platform owners and admins can change the rates.</p>
      )}
    </form>
  );
}
