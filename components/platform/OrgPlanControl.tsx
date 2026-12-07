'use client';

import { useState } from 'react';
import styles from './platform.module.css';

// Organization → Overview: move to another plan, optionally (re)starting a trial.
export default function OrgPlanControl({ orgId, current, plans }: { orgId: string; current: string; plans: { id: string; name: string }[] }) {
  const [plan, setPlan] = useState(current || plans[0]?.id || '');
  const [trialDays, setTrialDays] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setBusy(true);
    setError('');
    const response = await fetch(`/api/platform/organizations/${orgId}/plan`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan, trialDays: trialDays === '' ? null : Number(trialDays) })
    });
    if (response.ok) window.location.reload();
    else {
      const data = await response.json().catch(() => ({}));
      setError(data?.error || 'Could not change the plan.');
      setBusy(false);
    }
  }

  return (
    <div className={styles.field} style={{ gap: 8 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={plan} onChange={(e) => setPlan(e.target.value)} aria-label="Plan">
          {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <input style={{ width: 150 }} inputMode="numeric" placeholder="Trial days (optional)" value={trialDays} onChange={(e) => setTrialDays(e.target.value)} aria-label="Trial days" />
        <button type="button" className={styles.primary} onClick={save} disabled={busy || (plan === current && trialDays === '')}>{busy ? 'Saving…' : 'Change plan'}</button>
      </div>
      {error && <div className={styles.error}>{error}</div>}
    </div>
  );
}
