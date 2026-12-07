'use client';

import { useState } from 'react';
import styles from './platform.module.css';

export default function OrgStatusActions({ id, status, canManage, isHome }: { id: string; status: string; canManage: boolean; isHome: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!canManage) return null;
  const target = status === 'suspended' ? 'active' : 'suspended';
  if (target === 'suspended' && isHome) return null;

  async function change() {
    if (target === 'suspended' && !window.confirm('Suspend this organization? Its people keep read access until Phase 3 makes suspension read-only.')) return;
    setBusy(true);
    setError('');
    const response = await fetch(`/api/platform/organizations/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: target }) });
    if (response.ok) window.location.reload();
    else {
      const data = await response.json().catch(() => ({}));
      setError(data?.error || 'Could not change the status.');
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" className={target === 'suspended' ? styles.secondary : styles.primary} onClick={change} disabled={busy}>
        {busy ? 'Saving…' : target === 'suspended' ? 'Suspend organization' : 'Reactivate organization'}
      </button>
      {error && <div className={styles.error} style={{ marginTop: 8 }}>{error}</div>}
    </div>
  );
}
