'use client';

import { useState } from 'react';
import styles from './platform.module.css';

// Platform → Audit log → "Check integrity" (docs/enterprise-saas-audit.md §17):
// recomputes every hash of the audit chain and reports the first row that no
// longer matches. The chain alone can't show entries cut off the end, so the
// check also takes a checkpoint saved earlier outside the system (§19): if
// that entry is gone or different, the check fails. The server also writes
// the head to its log daily ("[audit-head] …").

interface Result {
  ok: boolean;
  checked: number;
  unchained: number;
  head: { seq: number; hash: string } | null;
  firstBreak: { seq: number; reason: string } | null;
  checkpointChecked: boolean;
  /** The current head, "<seq>:<hash>": what to save for the next check. */
  checkpoint: string | null;
}

export default function AuditIntegrityCheck() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [copied, setCopied] = useState(false);

  async function run() {
    setBusy(true);
    setError('');
    setCopied(false);
    const response = await fetch('/api/platform/audit/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(saved.trim() ? { checkpoint: saved.trim() } : {})
    });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(String(data?.error || 'The check could not run.'));
      return;
    }
    setResult(data as Result);
  }

  return (
    <section className={styles.card} style={{ padding: '14px 20px', display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong>Integrity</strong>
        <span className={styles.muted}>Entries can’t be changed or deleted, and each one is chained to the one before by a hash.</span>
        <button type="button" className={styles.secondary} onClick={run} disabled={busy}>{busy ? 'Checking…' : 'Check integrity'}</button>
      </div>
      <div className={styles.field}>
        <label htmlFor="audit-checkpoint">Saved checkpoint (optional)</label>
        <input id="audit-checkpoint" value={saved} onChange={(e) => setSaved(e.target.value)} placeholder="1234:9f86d081884c7d65…" spellCheck={false} autoComplete="off" />
        <span className={styles.muted}>One you kept outside the system, or the value from an “[audit-head]” line in the server log. The check then also fails if entries were cut off the end.</span>
      </div>
      {error && <div className={styles.error} role="alert">{error}</div>}
      {result && (
        <div role="status" className={result.ok ? styles.success : styles.error}>
          {result.ok
            ? `Intact: ${result.checked} chained entr${result.checked === 1 ? 'y' : 'ies'} verified.`
            : `Broken at entry ${result.firstBreak?.seq}: ${result.firstBreak?.reason}. ${result.checked} entries before it verified.`}
          {result.ok && result.checkpointChecked && ' The saved checkpoint is still there and unchanged.'}
          {result.unchained > 0 && ` ${result.unchained} older entr${result.unchained === 1 ? 'y was' : 'ies were'} written before the chain existed and can’t be verified.`}
          {result.ok && result.checkpoint && (
            <div className={styles.muted} style={{ marginTop: 4, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span>Checkpoint to save outside the system:</span>
              <span className={styles.code} style={{ wordBreak: 'break-all' }}>{result.checkpoint}</span>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => navigator.clipboard?.writeText(result.checkpoint!).then(() => setCopied(true), () => setCopied(false))}
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
