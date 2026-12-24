'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import styles from './platform.module.css';
import { fetchWithStepUp } from '@/lib/platform/stepUpClient';
import { useConfirm } from '@/components/ui/ConfirmDialog';

// Platform → Organization → Infrastructure → Data migration: the details of
// the database move (docs/enterprise-saas-audit.md §14) — status, per-table
// verification and the log. Moves start from OrgDataMoveSection ("Move all
// data"); here only the recovery actions remain: Cut over a verified copy that
// was not switched automatically, Abort it, or retry a failed move back.
// Polls while something runs.

type Status = 'running' | 'verified' | 'failed' | 'cut_over' | 'rolling_back' | 'rolled_back' | 'aborted';

interface Checksum { rows: number; checksum: string }
interface Migration {
  id: string;
  status: Status;
  step: string;
  plan: { tenantTables: string[]; references: string[]; cyclic: string[] } | null;
  source_checksums: Record<string, Checksum> | null;
  target_checksums: Record<string, Checksum> | null;
  rows_copied: number;
  error: string | null;
  started_by: string;
  cut_over_at: string | null;
  cut_over_by: string | null;
  retain_until: string | null;
  finished_at: string | null;
  created_at: string;
  runningHere: boolean;
}
interface Log { id: string; at: string; step: string; level: 'info' | 'warn' | 'error'; message: string }
interface State {
  migrations: Migration[];
  logs: Log[];
  lock: { kind: 'migrating' | 'source_retained'; migration_id: string | null; created_at: string } | null;
  routingEnabled: boolean;
  retentionDays: number;
}

const STATUS_LABELS: Record<Status, string> = {
  running: 'Copying',
  verified: 'Verified — ready to cut over',
  failed: 'Failed',
  cut_over: 'Cut over',
  rolling_back: 'Rolling back',
  rolled_back: 'Rolled back',
  aborted: 'Aborted'
};
const BUSY: Status[] = ['running', 'rolling_back'];
// Log entries shown until "Show full log" is pressed (newest; the full log is long).
const LOG_PREVIEW = 5;

async function fetchState(url: string): Promise<{ state: State } | { error: string }> {
  const response = await fetch(url, { cache: 'no-store' }).catch(() => null);
  const data = response ? await response.json().catch(() => null) : null;
  if (response?.ok && data) return { state: data as State };
  return { error: String(data?.error || 'Could not load the migration status.') };
}

function fmt(at: string | null): string {
  return at ? new Date(at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

export default function OrgMigrationSection({ orgId, configStatus, canEdit }: { orgId: string; configStatus: string; canEdit: boolean }) {
  const confirm = useConfirm();
  const router = useRouter();
  const base = `/api/platform/organizations/${orgId}/infrastructure/migration`;
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [showSums, setShowSums] = useState(false);
  const [showLog, setShowLog] = useState(false);

  const load = useCallback(
    () =>
      fetchState(base).then((r) => {
        if ('state' in r) setState(r.state);
        else setError(r.error);
      }),
    [base]
  );

  const latest = state?.migrations[0] ?? null;
  // runningHere: still going on this server (e.g. switching over right after the copy verified).
  const working = !!latest && (latest.runningHere || (BUSY.includes(latest.status) && !latest.error));

  useEffect(() => {
    let live = true;
    fetchState(base).then((r) => {
      if (!live) return;
      if ('state' in r) setState(r.state);
      else setError(r.error);
    });
    return () => {
      live = false;
    };
  }, [base]);
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [working, load]);

  async function act(label: string, url: string, body: unknown, confirmText: string) {
    if (!(await confirm({ title: label === 'cutover' ? 'Cut over?' : label === 'abort' ? 'Abort the move?' : 'Retry moving back?', message: confirmText, confirmLabel: label === 'cutover' ? 'Cut over' : label === 'abort' ? 'Abort' : 'Retry', danger: label === 'abort' }))) return;
    setBusy(label);
    setError('');
    const response = await fetchWithStepUp(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    setBusy('');
    if (!response.ok) setError(String(data?.error || 'Something went wrong.'));
    await load();
    router.refresh();
  }

  if (!state) return error ? <section className={styles.card} style={{ padding: '14px 20px' }}><div className={styles.error}>{error}</div></section> : null;

  const open = latest && ['running', 'verified', 'cut_over', 'rolling_back'].includes(latest.status) ? latest : null;
  const canCutOver = canEdit && open?.status === 'verified' && state.routingEnabled;
  // Moving back starts from Move data above; a failed attempt is retried here.
  const canRollBack = canEdit && open?.status === 'rolling_back' && !!open.error && !open.runningHere;
  const canAbort = canEdit && open?.status === 'verified';
  const tables = Object.keys(latest?.source_checksums ?? {}).sort();

  return (
    <section className={styles.card}>
      <div style={{ padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <strong>Data migration</strong>
          <div className={styles.muted} style={{ fontSize: 13, marginTop: 4, maxWidth: 640 }}>
            Details of the database move started from Move data above: every table is copied and verified (row counts and checksums).
            Users can read but not save changes while it copies.
          </div>
          {latest && (
            <div className={styles.inlineRow} style={{ marginTop: 8, flexWrap: 'wrap' }}>
              <span className={styles.chip}>{STATUS_LABELS[latest.status]}</span>
              {latest.step && <span className={styles.chip}>Step: {latest.step}</span>}
              <span className={styles.chip}>{latest.rows_copied} rows copied</span>
              <span className={styles.chip}>Started {fmt(latest.created_at)} by {latest.started_by}</span>
              {latest.cut_over_at && <span className={styles.chip}>Cut over {fmt(latest.cut_over_at)}</span>}
              {state.lock && <span className={styles.chip}>Writes: {state.lock.kind === 'migrating' ? 'locked' : 'shared rows read-only'}</span>}
            </div>
          )}
        </div>
        {canEdit && (
          <div className={styles.inlineRow}>
            {canCutOver && (
              <button type="button" className={styles.primary} disabled={!!busy}
                onClick={() => act('cutover', `${base}/${open!.id}`, { action: 'cutover' }, `Cut over? The organization will be served from its dedicated database. Its shared rows stay read-only for ${state.retentionDays} days for rollback.`)}>
                {busy === 'cutover' ? 'Cutting over…' : 'Cut over'}
              </button>
            )}
            {canAbort && (
              <button type="button" className={styles.secondary} disabled={!!busy}
                onClick={() => act('abort', `${base}/${open!.id}`, { action: 'abort' }, 'Abort? The copy is removed from the dedicated database and writes are unlocked.')}>
                {busy === 'abort' ? 'Aborting…' : 'Abort'}
              </button>
            )}
            {canRollBack && (
              <button type="button" className={styles.secondary} disabled={!!busy}
                onClick={() => act('rollback', `${base}/${open!.id}`, { action: 'rollback' }, 'Roll back to the shared database? Writes are locked while any changes are copied back.')}>
                {busy === 'rollback' ? 'Starting…' : 'Retry moving back'}
              </button>
            )}
          </div>
        )}
      </div>

      <div style={{ padding: '0 20px 14px' }}>
        {error && <div className={styles.error}>{error}</div>}
        {latest?.error && <div className={styles.error}>{latest.error}</div>}
        {!open && configStatus !== 'ready' && configStatus !== 'active' && (
          <div className={styles.hint}>Test the connection (with the schema up to date) until the database is Ready, then use Move data above.</div>
        )}
        {open?.status === 'verified' && !state.routingEnabled && (
          <div className={styles.hint}>Dedicated-database routing (DEDICATED_DATABASES) is off on this server, so cut-over is unavailable. Turn it on, or abort.</div>
        )}
        {open?.status === 'cut_over' && open.step === 'copied_back' && (
          <div className={styles.hint}>Copied back to NANTA&apos;s database and verified. Choose in Move data above: switch to NANTA&apos;s database, or keep theirs.</div>
        )}
        {open?.status === 'cut_over' && (
          <div className={styles.hint}>
            Served from the dedicated database. The shared copy is kept read-only{latest?.retain_until ? `, and can be rolled back to, until at least ${fmt(latest.retain_until)}` : ' for rollback'};
            it is never deleted.
          </div>
        )}
        {working && <div className={styles.hint}>Working… this page refreshes every few seconds.</div>}
      </div>

      {tables.length > 0 && (
        <div style={{ padding: '0 20px 14px' }}>
          <button type="button" className={styles.secondary} onClick={() => setShowSums((v) => !v)}>
            {showSums ? 'Hide' : 'Show'} verification ({tables.length} tables)
          </button>
          {showSums && (
            <table className={styles.table} style={{ marginTop: 10 }}>
              <thead><tr><th>Table</th><th>Rows (shared)</th><th>Rows (dedicated)</th><th>Checksum</th></tr></thead>
              <tbody>
                {tables.map((t) => {
                  const s = latest!.source_checksums![t];
                  const d = latest!.target_checksums?.[t];
                  const same = !!d && d.rows === s.rows && d.checksum === s.checksum;
                  return (
                    <tr key={t}>
                      <td className={styles.code}>{t}</td>
                      <td>{s.rows}</td>
                      <td>{d ? d.rows : '—'}</td>
                      <td>{same ? 'Match' : 'Differs'} <span className={styles.muted}>{s.rows ? s.checksum.slice(0, 10) : '(empty)'}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {state.logs.length > 0 && (
        <>
        <div style={{ padding: '0 20px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span className={styles.muted} style={{ fontSize: 13 }}>
            {showLog || state.logs.length <= LOG_PREVIEW ? `Log (${state.logs.length} entries)` : `Latest ${LOG_PREVIEW} of ${state.logs.length} log entries`}
          </span>
          {state.logs.length > LOG_PREVIEW && (
            <button type="button" className={styles.secondary} onClick={() => setShowLog((v) => !v)}>
              {showLog ? 'Show latest only' : `Show full log (${state.logs.length} entries)`}
            </button>
          )}
        </div>
        <table className={styles.table}>
          <thead><tr><th>When</th><th>Step</th><th>Level</th><th>Message</th></tr></thead>
          <tbody>
            {(showLog ? state.logs : state.logs.slice(-LOG_PREVIEW)).map((l) => (
              <tr key={l.id}>
                <td className={styles.muted}>{fmt(l.at)}</td>
                <td>{l.step}</td>
                <td>{l.level === 'info' ? 'Info' : l.level === 'warn' ? 'Warning' : 'Error'}</td>
                <td>{l.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </>
      )}
    </section>
  );
}
