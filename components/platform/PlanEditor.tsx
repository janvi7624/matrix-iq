'use client';

import { FormEvent, useState } from 'react';
import Link from '@/components/ui/AppLink';
import { MODULE_GROUPS } from '@/lib/plans';
import styles from './platform.module.css';

// Create / edit a plan: prices, included modules and limits (empty = unlimited).
// Limits are enforced inside each organization in the next phase; today they
// are recorded and shown against usage.

const LIMITS: { key: string; label: string }[] = [
  { key: 'users', label: 'Employees' },
  { key: 'partners', label: 'Partners' },
  { key: 'departments', label: 'Departments' },
  { key: 'storageGb', label: 'File storage (GB)' },
  { key: 'emailsPerMonth', label: 'Emails / month' },
  { key: 'aiRunsPerMonth', label: 'AI runs / month' },
  { key: 'quotationsPerMonth', label: 'Quotations / month' }
];

export interface PlanEditorValue {
  id: string;
  name: string;
  tagline: string;
  priceMonthly: string;
  priceYearly: string;
  includedUsers: string;
  extraUserPrice: string;
  modules: string[];
  limits: Record<string, string>;
  trialDays: string;
  isPublic: boolean;
  isActive: boolean;
  sort: string;
}

export default function PlanEditor({ initial, isNew, canEdit }: { initial: PlanEditorValue; isNew: boolean; canEdit: boolean }) {
  const [v, setV] = useState(initial);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const set = (key: keyof PlanEditorValue) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [key]: e.target.value }));
  const toggleModule = (key: string) => setV((x) => ({ ...x, modules: x.modules.includes(key) ? x.modules.filter((m) => m !== key) : [...x.modules, key] }));

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setSaved(false);
    const response = await fetch(isNew ? '/api/platform/plans' : `/api/platform/plans/${v.id}`, {
      method: isNew ? 'POST' : 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...v, trialDays: Number(v.trialDays), sort: Number(v.sort) })
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(data?.error || 'Could not save the plan.');
      return;
    }
    if (isNew) window.location.href = `/platform/plans/${data.id}`;
    else setSaved(true);
  }

  return (
    <form className={`${styles.card} ${styles.form}`} onSubmit={save} noValidate>
      {error && <div className={styles.error}>{error}</div>}
      {saved && <div className={`${styles.success} ${styles.fieldWide}`}>Saved.</div>}

      <div className={styles.section}>Plan</div>
      <div className={styles.field}>
        <label htmlFor="p-id">Plan id</label>
        <input id="p-id" value={v.id} onChange={set('id')} disabled={!isNew || !canEdit} placeholder="pro" />
        <span className={styles.hint}>Can&apos;t be changed later; organizations are linked to it.</span>
      </div>
      <div className={styles.field}>
        <label htmlFor="p-name">Name</label>
        <input id="p-name" value={v.name} onChange={set('name')} disabled={!canEdit} />
      </div>
      <div className={`${styles.field} ${styles.fieldWide}`}>
        <label htmlFor="p-tag">Tagline</label>
        <input id="p-tag" value={v.tagline} onChange={set('tagline')} disabled={!canEdit} />
      </div>

      <div className={styles.section}>Pricing (₹, before GST — empty = quoted per customer)</div>
      <div className={styles.field}>
        <label htmlFor="p-pm">Monthly price</label>
        <input id="p-pm" inputMode="decimal" value={v.priceMonthly} onChange={set('priceMonthly')} disabled={!canEdit} />
      </div>
      <div className={styles.field}>
        <label htmlFor="p-py">Yearly price</label>
        <input id="p-py" inputMode="decimal" value={v.priceYearly} onChange={set('priceYearly')} disabled={!canEdit} />
      </div>
      <div className={styles.field}>
        <label htmlFor="p-iu">Employees included</label>
        <input id="p-iu" inputMode="numeric" value={v.includedUsers} onChange={set('includedUsers')} disabled={!canEdit} />
      </div>
      <div className={styles.field}>
        <label htmlFor="p-eu">Price per extra employee / month</label>
        <input id="p-eu" inputMode="decimal" value={v.extraUserPrice} onChange={set('extraUserPrice')} disabled={!canEdit} />
      </div>
      <div className={styles.field}>
        <label htmlFor="p-trial">Trial days</label>
        <input id="p-trial" inputMode="numeric" value={v.trialDays} onChange={set('trialDays')} disabled={!canEdit} />
      </div>
      <div className={styles.field}>
        <label htmlFor="p-sort">Order on pricing page</label>
        <input id="p-sort" inputMode="numeric" value={v.sort} onChange={set('sort')} disabled={!canEdit} />
      </div>
      <label className={styles.fieldWide} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
        <input type="checkbox" checked={v.isPublic} onChange={(e) => setV((x) => ({ ...x, isPublic: e.target.checked }))} disabled={!canEdit} /> Show on the public pricing page
      </label>
      <label className={styles.fieldWide} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
        <input type="checkbox" checked={v.isActive} onChange={(e) => setV((x) => ({ ...x, isActive: e.target.checked }))} disabled={!canEdit} /> Available for new organizations
      </label>

      <div className={styles.section}>Limits (empty = unlimited)</div>
      {LIMITS.map((l) => (
        <div key={l.key} className={styles.field}>
          <label htmlFor={`p-l-${l.key}`}>{l.label}</label>
          <input
            id={`p-l-${l.key}`}
            inputMode="numeric"
            value={v.limits[l.key] ?? ''}
            onChange={(e) => setV((x) => ({ ...x, limits: { ...x.limits, [l.key]: e.target.value } }))}
            disabled={!canEdit}
          />
        </div>
      ))}

      <div className={styles.section}>Modules included ({v.modules.length})</div>
      {MODULE_GROUPS.map((g) => (
        <div key={g.title} className={styles.field}>
          <label>{g.title}</label>
          {g.modules.map((m) => (
            <label key={m.key} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5, fontWeight: 500 }}>
              <input type="checkbox" checked={v.modules.includes(m.key)} onChange={() => toggleModule(m.key)} disabled={!canEdit} /> {m.name}
            </label>
          ))}
        </div>
      ))}

      <div className={styles.actions}>
        <Link href="/platform/plans" className={styles.secondary}>Back</Link>
        {canEdit && <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Saving…' : isNew ? 'Create plan' : 'Save plan'}</button>}
      </div>
    </form>
  );
}
