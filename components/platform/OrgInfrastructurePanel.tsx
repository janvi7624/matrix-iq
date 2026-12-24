'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Select from '@/components/ui/Select';
import { DATABASE_STATUS_LABELS, PROVIDER_LABELS } from '@/lib/infrastructure/databaseConfigShared';
import type { DatabaseConfigView, HealthCheck } from '@/lib/infrastructure/databaseConfigStore';
import OrgMigrationSection from './OrgMigrationSection';
import styles from './platform.module.css';
import { fetchWithStepUp } from '@/lib/platform/stepUpClient';
import { useConfirm } from '@/components/ui/ConfirmDialog';

// Platform → Organization → Infrastructure: where this organization's data
// lives. Choose the database, test the connection, see its health and
// schema. Switching the organization over is the managed migration below
// (OrgMigrationSection: data copied and verified first, then cut over).
//
// Two choices: the NANTA database (default) or the organization's own
// PostgreSQL, given as one URL. The URL never comes back from the server:
// its password is stored encrypted in the vault and the URL is not kept.

function fmt(at: string | null): string {
  return at ? new Date(at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

export default function OrgInfrastructurePanel({
  orgId,
  config,
  checks,
  expectedSchemaVersion,
  routingEnabled,
  canEdit
}: {
  orgId: string;
  config: DatabaseConfigView;
  checks: HealthCheck[];
  expectedSchemaVersion: string;
  routingEnabled: boolean;
  canEdit: boolean;
}) {
  const confirm = useConfirm();
  const router = useRouter();
  const active = config.status === 'active';
  const configured = config.mode === 'dedicated' && config.version > 0;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'disable' | 'change'>('');
  // Live organization: change the URL to the SAME database (new password / host).
  const [changing, setChanging] = useState(false);
  const [newUrl, setNewUrl] = useState('');
  // Connection test history: newest only until expanded.
  const [showChecks, setShowChecks] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [mode, setMode] = useState<'shared' | 'dedicated'>(config.mode);
  const [databaseUrl, setDatabaseUrl] = useState('');
  const [prep, setPrep] = useState<{
    running: boolean;
    ok: boolean | null;
    message: string;
    startedAt?: string | null;
    progress?: { migrated: number; current: string | null; position: number | null; total: number; recent: string[] };
  } | null>(null);
  const prepUrl = `/api/platform/organizations/${orgId}/infrastructure/database/prepare`;
  // Last known prep.running, read by loadPrep to spot "just finished".
  const prepRunningRef = useRef(false);
  useEffect(() => {
    prepRunningRef.current = Boolean(prep?.running);
  }, [prep?.running]);

  const loadPrep = useCallback(async () => {
    const response = await fetch(prepUrl, { cache: 'no-store' }).catch(() => null);
    const data = response?.ok ? await response.json().catch(() => null) : null;
    if (!data) return;
    // Decided here, not inside a setPrep updater: React runs updaters during
    // render, and router.refresh() there updates Router mid-render.
    const finished = prepRunningRef.current && !data.running;
    prepRunningRef.current = Boolean(data.running);
    setPrep(data);
    if (finished) router.refresh(); // finished: statuses changed
  }, [prepUrl, router]);
  // On opening the page: pick up a run already going (started earlier or elsewhere).
  useEffect(() => {
    if (!configured) return;
    let live = true;
    fetch(prepUrl, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (live && data?.running) setPrep(data);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [configured, prepUrl]);
  useEffect(() => {
    if (!prep?.running) return;
    const timer = setInterval(() => void loadPrep(), 3000);
    return () => clearInterval(timer);
  }, [prep?.running, loadPrep]);

  async function call(path: string, method: string, body: unknown): Promise<Record<string, unknown> | null> {
    const response = await fetchWithStepUp(`/api/platform/organizations/${orgId}/infrastructure/database${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      setError(String(data?.error || 'Something went wrong.'));
      return null;
    }
    return data;
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy('save');
    setError('');
    setNotice('');
    const data = await call('', 'PUT', mode === 'dedicated' ? { mode: 'dedicated', databaseUrl } : { mode: 'shared' });
    setBusy('');
    setDatabaseUrl('');
    if (!data) return;
    setOpen(false);
    router.refresh();
    // Check it straight away.
    if (mode === 'dedicated') await test();
    else setNotice('Saved. The organization uses the NANTA database.');
  }

  async function changeConnection(event: FormEvent) {
    event.preventDefault();
    if (!(await confirm({ title: 'Switch to the new database URL?', message: 'It must reach the same database. The new connection is tested and its data compared with the current one first; nothing is copied.', confirmLabel: 'Check and switch' }))) return;
    setBusy('change');
    setError('');
    setNotice('');
    const data = await call('/connection', 'POST', { databaseUrl: newUrl });
    setBusy('');
    setNewUrl('');
    if (!data) return;
    setChanging(false);
    setNotice('Database URL changed. The organization now connects with the new URL.');
    router.refresh();
  }

  async function setUpTables() {
    if (!(await confirm({ title: 'Run pending migrations?', message: 'Only the migrations the organization’s database is missing run; nothing is deleted.', confirmLabel: 'Run migrations' }))) return;
    setError('');
    setNotice('');
    const response = await fetchWithStepUp(prepUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return setError(String(data?.error || 'Something went wrong.'));
    setPrep(data);
  }

  async function test() {
    setBusy('test');
    setError('');
    setNotice('');
    const data = await call('/test', 'POST', {});
    setBusy('');
    if (!data) return;
    const outcome = data.outcome as { ok: boolean; message: string };
    if (outcome.ok) setNotice(outcome.message);
    else setError(`Connection failed: ${outcome.message}`);
    setPrep(null);
    router.refresh();
  }

  async function toggleDisabled() {
    setBusy('disable');
    setError('');
    setNotice('');
    const data = await call('/disable', 'POST', { disabled: config.status !== 'disabled' });
    setBusy('');
    if (data) router.refresh();
  }

  return (
    <>
      <section className={styles.card}>
        <div style={{ padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <strong>Database</strong>
            <div className={styles.muted} style={{ fontSize: 13, marginTop: 4 }}>
              {config.mode === 'shared' || !configured
                ? 'NANTA database (default). The organization has no own database.'
                : `${PROVIDER_LABELS[config.provider]} · ${config.host}:${config.port}/${config.databaseName} · user ${config.username}`}
            </div>
            {configured && (
              <div className={styles.inlineRow} style={{ marginTop: 8, flexWrap: 'wrap' }}>
                <span className={styles.chip}>{DATABASE_STATUS_LABELS[config.status]}</span>
                <span className={styles.chip}>Password: {config.secret}</span>
                <span className={styles.chip}>TLS: {config.tlsMode}</span>
                <span className={styles.chip}>Pool: {config.poolMax}</span>
                <span className={styles.chip}>Config v{config.version}</span>
              </div>
            )}
          </div>
          {canEdit && (
            <div className={styles.inlineRow}>
              {configured && !active && config.status !== 'disabled' && (
                <button type="button" className={styles.secondary} onClick={test} disabled={!!busy}>
                  {busy === 'test' ? 'Testing…' : 'Test connection'}
                </button>
              )}
              {configured && !active && (
                <button type="button" className={styles.secondary} onClick={toggleDisabled} disabled={!!busy}>
                  {busy === 'disable' ? 'Saving…' : config.status === 'disabled' ? 'Enable' : 'Disable'}
                </button>
              )}
              {active && configured && (
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => {
                    setChanging((v) => !v);
                    setNewUrl('');
                  }}
                  disabled={!!busy}
                >
                  {changing ? 'Close' : 'Edit database URL'}
                </button>
              )}
              {!active && (
                <button type="button" className={styles.secondary} onClick={() => setOpen((v) => !v)} disabled={!!busy}>
                  {open ? 'Close' : configured ? 'Edit' : 'Choose where data lives'}
                </button>
              )}
            </div>
          )}
        </div>

        {(error || notice) && (
          <div style={{ padding: '0 20px 14px' }}>
            {error && <div className={styles.error}>{error}</div>}
            {notice && <div className={styles.hint}>{notice}</div>}
          </div>
        )}

        {changing && canEdit && active && configured && (
          <form className={styles.form} style={{ padding: '0 20px 20px' }} onSubmit={changeConnection} noValidate>
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label htmlFor="db-new-url">New database URL</label>
              <input
                id="db-new-url"
                type="password"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                placeholder="postgres://user:password@db.example.com:5432/matrixiq?sslmode=verify-full"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            <div className={`${styles.hint} ${styles.fieldWide}`}>
              For the same database at a new address or with a new password. The new URL is tested and this organization’s data is compared
              with the current connection before it is used — if it is a different database, nothing changes. To move the data to another
              database, use Move data below. The URL is never shown again.
            </div>
            <div className={styles.actions}>
              <button type="submit" className={styles.primary} disabled={!!busy || !newUrl.trim()}>
                {busy === 'change' ? 'Checking and switching…' : 'Save new URL'}
              </button>
            </div>
          </form>
        )}

        {open && canEdit && !active && (
          <form className={styles.form} style={{ padding: '0 20px 20px' }} onSubmit={save} noValidate>
            <div className={styles.field}>
              <label htmlFor="db-mode">Where the data lives</label>
              <Select id="db-mode" value={mode} onChange={(e) => setMode(e.target.value === 'dedicated' ? 'dedicated' : 'shared')}>
                <option value="shared">NANTA database (default)</option>
                <option value="dedicated">Own database</option>
              </Select>
            </div>
            {mode === 'dedicated' && (
              <>
                <div className={`${styles.field} ${styles.fieldWide}`}>
                  <label htmlFor="db-url">Database URL</label>
                  <input
                    id="db-url"
                    type="password"
                    value={databaseUrl}
                    onChange={(e) => setDatabaseUrl(e.target.value)}
                    placeholder="postgres://user:password@db.example.com:5432/matrixiq?sslmode=verify-full"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
                <div className={`${styles.hint} ${styles.fieldWide}`}>
                  The URL is never shown again: the password is stored encrypted in the vault and the URL itself is not kept. Without sslmode the
                  certificate is fully verified. sslmode=disable is allowed only for a database at a private IP address.
                  {configured && ' To change the connection, enter the full URL again.'}
                </div>
              </>
            )}
            <div className={styles.actions}>
              <button type="submit" className={styles.primary} disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save configuration'}</button>
            </div>
          </form>
        )}
      </section>

      {configured && (
        <section className={styles.card} style={{ padding: '14px 20px' }}>
          <strong>Schema</strong>
          <div className={styles.muted} style={{ fontSize: 13, marginTop: 4 }}>
            Applied: <span className={styles.code}>{config.schemaVersion ?? 'unknown (test the connection)'}</span>
            <br />
            This build expects: <span className={styles.code}>{expectedSchemaVersion}</span> — {config.schemaCurrent ? 'up to date.' : 'behind.'}
          </div>
          <div className={styles.hint} style={{ marginTop: 8 }}>
            {config.schemaCurrent
              ? 'Its tables are up to date with this build. After an update of the app, run the new migrations here.'
              : config.schemaVersion || config.status === 'validated' || active
                ? 'The connection works, but this database is missing some of this app’s migrations. Run them here — only the pending ones run, then the connection is tested again.'
                : 'Test the connection first, then run the migrations here to create this app’s tables.'}
            {canEdit && config.status !== 'disabled' && (
              <div style={{ marginTop: 8 }}>
                <button
                  type="button"
                  className={config.schemaCurrent ? styles.secondary : styles.primary}
                  onClick={setUpTables}
                  disabled={!!busy || !!prep?.running || (!config.schemaVersion && config.status !== 'validated' && !active)}
                >
                  {prep?.running ? 'Running migrations… (this can take a few minutes)' : 'Run pending migrations'}
                </button>
              </div>
            )}
            <div className={styles.muted} style={{ marginTop: 6 }}>
              Or from a terminal with this build: <span className={styles.code}>npm run db:migrate:org -- {orgId}</span>
            </div>
          </div>
          {prep?.running && (
            <div className={styles.hint} role="status" aria-live="polite" style={{ marginTop: 8 }}>
              <strong>Running migrations…</strong>{' '}
              {prep.progress?.migrated ? `${prep.progress.migrated} migration(s) applied so far.` : 'Starting the migrations…'}
              {prep.progress?.position && prep.progress.total ? (
                <>
                  {' '}
                  Migration {prep.progress.position} of {prep.progress.total}.
                  <div style={{ marginTop: 6, height: 6, borderRadius: 3, background: '#e5e7eb', overflow: 'hidden' }}>
                    <div style={{ width: `${Math.round((prep.progress.position / prep.progress.total) * 100)}%`, height: '100%', background: '#16a34a' }} />
                  </div>
                </>
              ) : null}
              {prep.progress?.current && (
                <div className={styles.muted} style={{ marginTop: 6 }}>
                  Now: <span className={styles.code}>{prep.progress.current}</span>
                </div>
              )}
              {!!prep.progress?.recent?.length && (
                <div className={styles.muted} style={{ marginTop: 4, fontSize: 12 }}>
                  Done: {prep.progress.recent.map((r) => r.replace(/^\d{14}-/, '').replace(/\.js$/, '')).join(' · ')}
                </div>
              )}
              <div className={styles.muted} style={{ marginTop: 4, fontSize: 12 }}>
                A remote database can take several minutes. You can leave this page; it keeps running.
              </div>
            </div>
          )}
          {prep && !prep.running && prep.message && (
            <div className={prep.ok ? styles.hint : styles.error} style={{ marginTop: 8 }}>{prep.message}</div>
          )}
          <div className={styles.hint} style={{ marginTop: 8 }}>
            {active
              ? 'This organization is served by this database.'
              : 'This organization still uses the NANTA database. When this shows Ready, use “Move all data to their storage” below.'}
            {!routingEnabled && ' Dedicated-database routing (DEDICATED_DATABASES) is off on this server.'}
          </div>
        </section>
      )}

      {configured && <OrgMigrationSection orgId={orgId} configStatus={config.status} canEdit={canEdit} />}

      {checks.length > 0 && (
        <section className={styles.card}>
          <div style={{ padding: '14px 20px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <strong>Connection tests</strong>
            {checks.length > 1 && (
              <button type="button" className={styles.secondary} onClick={() => setShowChecks((v) => !v)}>
                {showChecks ? 'Show latest only' : `Show all (${checks.length})`}
              </button>
            )}
          </div>
          <table className={styles.table}>
            <thead>
              <tr><th>When</th><th>Result</th><th>Latency</th><th>TLS</th><th>Schema</th><th>By</th><th>Message</th></tr>
            </thead>
            <tbody>
              {(showChecks ? checks : checks.slice(0, 1)).map((c) => (
                <tr key={c.id}>
                  <td className={styles.muted}>{fmt(c.checkedAt)}</td>
                  <td>{c.ok ? 'OK' : 'Failed'}</td>
                  <td>{c.latencyMs != null ? `${c.latencyMs} ms` : '—'}</td>
                  <td>{c.tls == null ? '—' : c.tls ? 'Yes' : 'No'}</td>
                  <td className={styles.muted}>{c.schemaVersion?.slice(0, 14) ?? '—'}</td>
                  <td className={styles.muted}>{c.checkedBy || '—'}</td>
                  <td>{c.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
