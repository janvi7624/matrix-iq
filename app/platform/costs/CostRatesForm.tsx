'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { CostRates } from '@/lib/platform/settings';
import styles from '@/components/platform/platform.module.css';

// "Cost rates" card on /platform/costs. Owners and admins edit; billing sees
// the values read-only. Saving re-renders the report with the new rates.

export interface CostRateField {
  key: keyof CostRates;
  label: string;
  hint: string;
}

export default function CostRatesForm({
  initial,
  fields,
  canEdit,
  updatedAt,
  updatedBy
}: {
  initial: CostRates;
  fields: CostRateField[];
  canEdit: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.key, String(initial[f.key])])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const res = await fetch('/api/platform/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ costRates: values })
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
        Multiplied by each organization’s usage to estimate its monthly cost. The defaults are placeholders — replace them with the real bills.
        {updatedAt ? ` Last changed ${new Date(updatedAt).toLocaleString('en-IN')}${updatedBy ? ` by ${updatedBy}` : ''}.` : ' Never changed (defaults).'}
      </p>
      {fields.map((f) => (
        <div key={f.key} className={styles.field}>
          <label htmlFor={`rate-${f.key}`}>{f.label}</label>
          <input
            id={`rate-${f.key}`}
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            value={values[f.key] ?? ''}
            disabled={!canEdit || saving}
            onChange={(e) => {
              const v = e.target.value;
              setValues((prev) => ({ ...prev, [f.key]: v }));
              setSaved(false);
            }}
            required
          />
          <span className={styles.hint}>{f.hint}</span>
        </div>
      ))}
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
