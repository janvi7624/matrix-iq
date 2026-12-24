'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/ui/AppLink';
import styles from './platform.module.css';

export interface ReleaseRow {
  version: string;
  notes: string;
  releasedAt: string;
  releasedBy: string;
  customizationId: string | null;
  customizationNumber: string | null;
}

// Release history of a module. The code itself ships with the application
// after review; this records which version went out, when and why.
export default function ModuleReleases({ moduleKey, current, releases, canEdit }: { moduleKey: string; current: string; releases: ReleaseRow[]; canEdit: boolean }) {
  const router = useRouter();
  const [version, setVersion] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const response = await fetch(`/api/platform/modules/${encodeURIComponent(moduleKey)}/releases`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, notes }) });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) return setError(data?.error || 'Could not record the release.');
    setVersion('');
    setNotes('');
    router.refresh();
  }

  return (
    <section className={styles.card}>
      <div style={{ padding: '14px 20px' }}>
        <strong>Releases</strong> <span className={styles.muted}>· current v{current}</span>
      </div>
      <div className={styles.list}>
        {releases.length === 0 && <div className={styles.listRow}><span className={styles.muted}>No releases recorded.</span></div>}
        {releases.map((r) => (
          <div key={r.version} className={styles.listRow}>
            <div className={styles.listMain}>
              <strong>v{r.version}</strong>
              <span className={styles.muted}>
                {r.releasedAt.slice(0, 10)} · {r.releasedBy}
                {r.customizationId && <> · <Link href={`/platform/customizations/${r.customizationId}`}>{r.customizationNumber}</Link></>}
              </span>
              {r.notes && <span className={styles.preWrap}>{r.notes}</span>}
            </div>
          </div>
        ))}
      </div>
      {canEdit && (
        <form className={styles.form} style={{ padding: 20, borderTop: '1px solid #eef1f5' }} onSubmit={submit} noValidate>
          {error && <div className={`${styles.error} ${styles.fieldWide}`}>{error}</div>}
          <div className={styles.field}><label htmlFor="r-ver">Version</label><input id="r-ver" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="1.1.0" maxLength={20} /></div>
          <div className={`${styles.field} ${styles.fieldWide}`}><label htmlFor="r-notes">What changed</label><textarea id="r-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          <div className={styles.actions}><button type="submit" className={styles.secondary} disabled={busy || !version.trim()}>Record release</button></div>
        </form>
      )}
    </section>
  );
}
