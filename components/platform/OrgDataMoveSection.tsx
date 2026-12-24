'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import styles from './platform.module.css';
import { fetchWithStepUp } from '@/lib/platform/stepUpClient';
import { awaitingSwitchChoice, moveInProgress, type MoveDirection, type MovePlan, type MoveState } from '@/lib/infrastructure/movePlan';
import { useConfirm } from '@/components/ui/ConfirmDialog';

// Platform → Organization → Infrastructure → Move data: one button moves all
// of an organization's data — database and files — to its own database and
// bucket; the other brings it all back to NANTA. Nothing is deleted on either
// side. Polls while a move runs.

type State = MoveState & { plan: Record<MoveDirection, MovePlan> };

const DB_STATUS: Record<string, string> = {
  running: 'Copying and verifying…',
  verified: 'Copied and verified — waiting to switch over',
  failed: 'Last move failed',
  cut_over: 'In the organization’s database',
  rolling_back: 'Moving back to NANTA…',
  rolled_back: 'Back in NANTA’s database',
  aborted: 'Move aborted'
};

const DB_PHASE: Record<string, string> = {
  validate: 'Checking their database',
  copy: 'Copying tables',
  verify: 'Checking every table matches',
  cutover: 'Switching over',
  copy_back: 'Copying changes back to NANTA',
  verify_back: 'Checking NANTA’s copy matches',
  cleanup: 'Finishing up'
};
const FILE_STEP: Record<string, string> = {
  start: 'Starting',
  test: 'Testing their bucket',
  activate: 'Sending new uploads to their bucket',
  switch_back: 'Sending new uploads back to NANTA',
  wait: 'Waiting for every server to switch (about 35 s)',
  list: 'Listing the files',
  copy: 'Copying files',
  release: 'Finishing up'
};

function Bar({ done, total }: { done: number; total: number }) {
  const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <div style={{ marginTop: 6, height: 6, borderRadius: 3, background: '#e5e7eb', overflow: 'hidden', maxWidth: 420 }} aria-hidden>
      <div style={{ width: `${pct}%`, height: '100%', background: '#16a34a', transition: 'width .4s' }} />
    </div>
  );
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function fmt(at: string | null): string {
  return at ? new Date(at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

export default function OrgDataMoveSection({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const confirm = useConfirm();
  const router = useRouter();
  const url = `/api/platform/organizations/${orgId}/infrastructure/move`;
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState<'' | MoveDirection | 'switch' | 'keep'>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const response = await fetch(url, { cache: 'no-store' }).catch(() => null);
    const data = response ? await response.json().catch(() => null) : null;
    if (response?.ok && data) setState(data as State);
    else setError(String(data?.error || 'Could not load the move status.'));
  }, [url]);

  useEffect(() => {
    let live = true;
    fetch(url, { cache: 'no-store' })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (!live) return;
        if (ok) setState(d as State);
        else setError(String(d?.error || 'Could not load the move status.'));
      })
      .catch(() => live && setError('Could not load the move status.'));
    return () => {
      live = false;
    };
  }, [url]);

  const working = !!state && moveInProgress(state);
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [working, load]);
  // When a move finishes, refresh the cards above (statuses changed).
  const wasWorking = useRef(false);
  useEffect(() => {
    if (wasWorking.current && !working) router.refresh();
    wasWorking.current = working;
  }, [working, router]);

  async function move(direction: MoveDirection) {
    const text =
      direction === 'to_own'
        ? 'Move all of this organization’s data to its own database and storage? While the database copies, its users can read but not save. NANTA keeps its copy.'
        : 'Copy all of this organization’s data back to NANTA? While the database copies, its users can read but not save. When the copy is checked you choose whether to switch to NANTA’s database or keep theirs — until then it keeps using its own database.' +
          (state?.plan.to_nanta.files ? ' Files are moved back to NANTA’s storage straight away.' : '');
    if (!(await confirm({ title: direction === 'to_own' ? 'Move data to their storage?' : 'Move data back to NANTA?', message: text, confirmLabel: direction === 'to_own' ? 'Start moving' : 'Start copying back' }))) return;
    setBusy(direction);
    setError('');
    setNotice('');
    const response = await fetchWithStepUp(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ direction }) });
    const data = await response.json().catch(() => ({}));
    setBusy('');
    if (!response.ok) setError(String(data?.error || 'Something went wrong.'));
    else {
      const parts = (data.started as string[]).join(' and ');
      setNotice(`Started moving the ${parts}.${(data.errors as string[]).length ? ` ${(data.errors as string[]).join(' ')}` : ''}`);
    }
    await load();
    router.refresh();
  }

  // After a copy back: switch to NANTA's database, or keep the organization's own.
  async function choose(choice: 'switch' | 'keep', migrationId: string) {
    const text =
      choice === 'switch'
        ? 'Switch this organization to NANTA’s database? Its users can read but not save for a minute or two while any last changes are copied and checked. After the switch is verified, the copy in their database is removed so a later move can start clean.'
        : 'Keep this organization on its own database? Nothing changes for its users. NANTA’s copy stays read-only, and you can move back again at any time.';
    if (!(await confirm({ title: choice === 'switch' ? 'Switch to NANTA’s database?' : 'Keep their own database?', message: text, confirmLabel: choice === 'switch' ? 'Switch to NANTA' : 'Keep their database' }))) return;
    setBusy(choice);
    setError('');
    setNotice('');
    const response = await fetchWithStepUp(`/api/platform/organizations/${orgId}/infrastructure/migration/${migrationId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: choice === 'switch' ? 'rollback' : 'keep_own' })
    });
    const data = await response.json().catch(() => ({}));
    setBusy('');
    if (!response.ok) setError(String(data?.error || 'Something went wrong.'));
    else setNotice(choice === 'switch' ? 'Switching to NANTA’s database…' : 'Kept on their own database.');
    await load();
    router.refresh();
  }

  if (!state) return error ? <section className={styles.card} style={{ padding: '14px 20px' }}><div className={styles.error}>{error}</div></section> : null;

  const m = state.migration;
  const f = state.fileMove;
  const toOwn = state.plan.to_own;
  const toNanta = state.plan.to_nanta;
  const choosing = awaitingSwitchChoice(state);

  return (
    <section className={styles.card} style={{ padding: '14px 20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <strong>Move data</strong>
          <div className={styles.muted} style={{ fontSize: 13, marginTop: 4, maxWidth: 640 }}>
            Moves this organization&apos;s database and files together. The database is copied and checked table by table before it switches;
            files are copied and their sizes checked. Nothing is deleted on either side.
          </div>
        </div>
        {canEdit && (
          <div className={styles.inlineRow}>
            <button type="button" className={styles.primary} disabled={!!busy || working || (!toOwn.database && !toOwn.files)} onClick={() => move('to_own')}>
              {busy === 'to_own' ? 'Starting…' : 'Move all data to their storage'}
            </button>
            <button type="button" className={styles.secondary} disabled={!!busy || working || (!toNanta.database && !toNanta.files)} onClick={() => move('to_nanta')}>
              {busy === 'to_nanta' ? 'Starting…' : 'Move all data back to NANTA'}
            </button>
          </div>
        )}
      </div>

      <table className={styles.table} style={{ marginTop: 12 }}>
        <tbody>
          <tr>
            <td style={{ width: 120 }}><strong>Database</strong></td>
            <td>
              {choosing
                ? 'Copied to NANTA’s database and checked — still using their database'
                : m ? DB_STATUS[m.status] ?? m.status : state.database.status === 'active' ? DB_STATUS.cut_over : 'In NANTA’s database'}
              {m?.progress && (
                <div role="status" aria-live="polite" style={{ marginTop: 4 }}>
                  <span className={styles.muted}>
                    {DB_PHASE[m.progress.phase] ?? m.progress.phase}
                    {m.progress.tablesTotal > 0 && (m.progress.phase === 'copy' || m.progress.phase === 'copy_back') &&
                      ` — table ${Math.min(m.progress.tablesDone + 1, m.progress.tablesTotal)} of ${m.progress.tablesTotal}, ${m.progress.rows.toLocaleString('en-IN')} rows copied`}
                    …
                  </span>
                  {(m.progress.phase === 'copy' || m.progress.phase === 'copy_back') && <Bar done={m.progress.tablesDone} total={m.progress.tablesTotal} />}
                  {m.progress.currentTable && (
                    <div className={styles.muted} style={{ fontSize: 12, marginTop: 4 }}>
                      Now: <span className={styles.code}>{m.progress.currentTable}</span>
                    </div>
                  )}
                </div>
              )}
              {m && !m.progress && m.rowsCopied ? <span className={styles.muted}> · {m.rowsCopied.toLocaleString('en-IN')} rows copied</span> : null}
              {m?.error && <div className={styles.error} style={{ marginTop: 4 }}>{m.error}</div>}
            </td>
          </tr>
          <tr>
            <td><strong>Files</strong></td>
            <td>
              {!f
                ? state.storage.activatedAt ? 'New files go to the organization’s bucket' : 'With NANTA'
                : f.status === 'running'
                  ? (
                    <span role="status" aria-live="polite">
                      {f.direction === 'to_own' ? 'Moving to their bucket' : 'Moving back to NANTA'} — {FILE_STEP[f.step] ?? f.step}
                      {f.step === 'copy' && ` — ${f.filesCopied + f.filesSkipped} of ${f.filesTotal} files (${f.filesCopied} copied, ${f.filesSkipped} already there, ${size(f.bytesCopied ?? 0)})`}…
                      {f.step === 'copy' && <Bar done={f.filesCopied + f.filesSkipped} total={f.filesTotal} />}
                    </span>
                  )
                  : f.status === 'done'
                    ? f.message
                    : 'Last move failed'}
              {f && <span className={styles.muted}> · {fmt(f.createdAt)}</span>}
              {f?.status === 'failed' && f.error && <div className={styles.error} style={{ marginTop: 4 }}>{f.error}</div>}
            </td>
          </tr>
        </tbody>
      </table>

      {choosing && m && (
        <div className={styles.hint} role="status" style={{ marginTop: 12 }}>
          <strong>All of this organization’s data is in NANTA’s database and every table matches.</strong> Which database should it use now?
          {canEdit ? (
            <div className={styles.inlineRow} style={{ marginTop: 8 }}>
              <button type="button" className={styles.primary} disabled={!!busy || working} onClick={() => choose('switch', m.id)}>
                {busy === 'switch' ? 'Starting…' : 'Switch to NANTA’s database'}
              </button>
              <button type="button" className={styles.secondary} disabled={!!busy || working} onClick={() => choose('keep', m.id)}>
                {busy === 'keep' ? 'Saving…' : 'Keep their own database'}
              </button>
            </div>
          ) : (
            <div className={styles.muted} style={{ marginTop: 4 }}>An owner with infrastructure access can choose.</div>
          )}
        </div>
      )}

      <div style={{ marginTop: 10 }}>
        {error && <div className={styles.error}>{error}</div>}
        {notice && <div className={styles.hint}>{notice}</div>}
        {working && <div className={styles.hint}>Working… this refreshes every few seconds. Details are in Data migration below.</div>}
        {canEdit && !working && (
          <div className={styles.muted} style={{ fontSize: 13 }}>
            {!toOwn.database && !toOwn.files && !toNanta.database && !toNanta.files ? (
              <>Nothing to move. {toOwn.reasons.join(' ')}</>
            ) : (
              <>
                {(toOwn.database || toOwn.files) && <div>Moves to their storage: {[toOwn.database && 'database', toOwn.files && 'files'].filter(Boolean).join(' and ')}. {toOwn.reasons.join(' ')}</div>}
                {(toNanta.database || toNanta.files) && <div>Moves back to NANTA: {[toNanta.database && 'database', toNanta.files && 'files'].filter(Boolean).join(' and ')}. {toNanta.reasons.join(' ')}</div>}
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
