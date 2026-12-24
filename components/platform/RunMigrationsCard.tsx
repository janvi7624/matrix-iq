'use client';

import { useCallback, useEffect, useState } from 'react';
import styles from './platform.module.css';
import { fetchWithStepUp } from '@/lib/platform/stepUpClient';
import { useConfirm } from '@/components/ui/ConfirmDialog';

// Platform → System health → Database migrations: every database this build
// uses (NANTA's shared one and each organization's own), how many migrations
// each is missing, and one button that runs them all — only what is pending.
// Polls while it runs, with live progress for the database running now.

interface Progress { migrated: number; current: string | null; position: number | null; total: number }
interface Item {
  key: string;
  name: string;
  pending: number | null;
  status?: 'waiting' | 'running' | 'done' | 'failed' | 'skipped';
  message?: string;
  progress?: Progress | null;
}
interface Data {
  targets: Item[];
  run: { running: boolean; by: string; startedAt: string | null; finishedAt: string | null; items: Item[] };
}

const STATUS: Record<NonNullable<Item['status']>, string> = {
  waiting: 'Waiting',
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  skipped: 'Skipped'
};

function pendingText(n: number | null): string {
  if (n === null) return 'Unknown — never tested';
  return n === 0 ? 'Up to date' : `${n} pending`;
}

function fmt(at: string | null): string {
  return at ? new Date(at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

export default function RunMigrationsCard({ canRun }: { canRun: boolean }) {
  const confirm = useConfirm();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch('/api/platform/migrations', { cache: 'no-store' }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body) setData(body as Data);
    else setError(String(body?.error || 'Could not load the migration status.'));
  }, []);

  useEffect(() => {
    let live = true;
    fetch('/api/platform/migrations', { cache: 'no-store' })
      .then((r) => r.json().then((b) => ({ ok: r.ok, b })))
      .then(({ ok, b }) => {
        if (!live) return;
        if (ok) setData(b as Data);
        else setError(String(b?.error || 'Could not load the migration status.'));
      })
      .catch(() => live && setError('Could not load the migration status.'));
    return () => {
      live = false;
    };
  }, []);

  const running = !!data?.run.running;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [running, load]);

  async function runAll() {
    if (!(await confirm({ title: 'Run pending migrations?', message: 'Every pending migration runs on NANTA’s database and on each organization’s own database. Databases that are up to date are skipped.', confirmLabel: 'Run migrations' }))) return;
    setBusy(true);
    setError('');
    const response = await fetchWithStepUp('/api/platform/migrations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const body = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) setError(String(body?.error || 'Something went wrong.'));
    await load();
  }

  const rows: Item[] = data ? (data.run.running || data.run.items.length ? mergeRows(data) : data.targets) : [];
  const anyPending = !!data?.targets.some((t) => t.pending !== 0);
  const live = rows.find((r) => r.status === 'running');

  return (
    <section className={styles.card} style={{ padding: '14px 20px', marginTop: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 className={styles.healthTitle} style={{ margin: 0 }}>Database migrations</h2>
          <div className={styles.muted} style={{ fontSize: 13, marginTop: 4, maxWidth: 640 }}>
            NANTA&apos;s database and every organization&apos;s own database. The button runs only what each one is missing; databases that are up to date are skipped.
          </div>
        </div>
        {canRun && (
          <button type="button" className={styles.primary} onClick={runAll} disabled={busy || running || !data || !anyPending}>
            {running ? 'Running migrations…' : busy ? 'Starting…' : anyPending ? 'Run pending migrations' : 'All up to date'}
          </button>
        )}
      </div>

      {error && <div className={styles.error} style={{ marginTop: 10 }}>{error}</div>}

      {live?.progress && (
        <div className={styles.hint} role="status" aria-live="polite" style={{ marginTop: 10 }}>
          <strong>{live.name}:</strong> {live.progress.migrated} migration(s) applied so far
          {live.progress.position ? ` — migration ${live.progress.position} of ${live.progress.total}` : ''}.
          {live.progress.position && live.progress.total ? (
            <div style={{ marginTop: 6, height: 6, borderRadius: 3, background: '#e5e7eb', overflow: 'hidden', maxWidth: 420 }}>
              <div style={{ width: `${Math.round((live.progress.position / live.progress.total) * 100)}%`, height: '100%', background: '#16a34a', transition: 'width .4s' }} />
            </div>
          ) : null}
          {live.progress.current && (
            <div className={styles.muted} style={{ marginTop: 4, fontSize: 12 }}>
              Now: <span className={styles.code}>{live.progress.current}</span>
            </div>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <table className={styles.table} style={{ marginTop: 12 }}>
          <thead>
            <tr><th>Database</th><th>Pending</th><th>Last run</th><th>Result</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>{r.name}</td>
                <td>{pendingText(r.pending)}</td>
                <td>{r.status ? STATUS[r.status] : '—'}</td>
                <td className={r.status === 'failed' ? styles.error : styles.muted} style={{ fontSize: 13 }}>{r.message || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data?.run.startedAt && (
        <div className={styles.muted} style={{ fontSize: 12, marginTop: 8 }}>
          Last run started {fmt(data.run.startedAt)} by {data.run.by}{data.run.finishedAt ? `, finished ${fmt(data.run.finishedAt)}` : ''}.
        </div>
      )}
    </section>
  );
}

/** The run's rows, with the current pending counts once it has finished. */
function mergeRows(data: Data): Item[] {
  if (data.run.running) return data.run.items;
  const now = new Map(data.targets.map((t) => [t.key, t]));
  const seen = new Set<string>();
  const merged = data.run.items.map((i) => {
    seen.add(i.key);
    return { ...i, pending: now.get(i.key)?.pending ?? i.pending };
  });
  return [...merged, ...data.targets.filter((t) => !seen.has(t.key))];
}
