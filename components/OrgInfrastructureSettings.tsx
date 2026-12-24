'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import CommonButton from '@/components/ui/CommonButton';
import Select from '@/components/ui/Select';
import { useToast } from '@/components/ui/ToastProvider';
import calcStyles from '@/components/calculator.module.css';
import {
  CHANGE_KIND_LABELS,
  CHANGE_STATUS_LABELS,
  describeRequest,
  REQUESTABLE_PROVIDERS,
  REQUESTABLE_STORAGE,
  type ChangeKind,
  type ChangeRequestView
} from '@/lib/infrastructure/changeRequestShared';
import { PROVIDER_LABELS, TLS_MODES, type DatabaseProvider, type TlsMode } from '@/lib/infrastructure/databaseConfigShared';
import { STORAGE_MODE_LABELS, type StorageMode } from '@/lib/infrastructure/storageConfigShared';
import type { CheckSummary, Health, OrgInfrastructureView } from '@/lib/infrastructure/orgInfrastructureShared';
import s from './infrastructureSettings.module.css';
import { useConfirm } from '@/components/ui/ConfirmDialog';

// Administration › Infrastructure (/settings/infrastructure, Super Admin):
// where this organization's data lives, masked; health and usage; and
// requests to NANTA TECH for a dedicated database or storage — with the
// password submitted once, sealed in the vault, never shown again
// (docs/enterprise-saas-audit.md §15). Only NANTA TECH approves and activates.

interface State {
  view: OrgInfrastructureView;
  requests: ChangeRequestView[];
}

const TLS_LABELS: Record<TlsMode, string> = {
  'verify-full': 'Encrypted, verify certificate (recommended)',
  require: 'Encrypted, do not verify certificate',
  disable: 'Not encrypted (private network only)'
};

function fmt(at: string | null | undefined): string {
  return at ? new Date(at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}
function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}
function HealthChip({ health }: { health: Health }) {
  const cls = health === 'ok' ? s.ok : health === 'failing' ? s.bad : s.warn;
  return <span className={`${s.chip} ${cls}`}>{health === 'ok' ? 'Healthy' : health === 'failing' ? 'Failing' : 'Not checked yet'}</span>;
}
function LastCheck({ check }: { check: CheckSummary | null }) {
  if (!check) return <>Never</>;
  return (
    <>
      {check.ok ? 'OK' : 'Failed'} · {fmt(check.at)}
      {check.latencyMs != null && ` · ${check.latencyMs} ms`}
      {check.message && <div className={s.muted}>{check.message}</div>}
    </>
  );
}

async function fetchState(): Promise<State | { error: string }> {
  const response = await fetch('/api/settings/infrastructure', { cache: 'no-store' }).catch(() => null);
  const data = response ? await response.json().catch(() => null) : null;
  if (response?.ok && data) return data as State;
  return { error: String(data?.error || 'Could not load your infrastructure.') };
}

const EMPTY_FORM = {
  provider: 'aws_rds' as DatabaseProvider,
  host: '',
  port: '5432',
  databaseName: '',
  username: '',
  tlsMode: 'verify-full' as TlsMode,
  allowPrivateNetwork: false,
  storageMode: 'customer_s3' as StorageMode,
  bucket: '',
  region: '',
  prefix: '',
  kmsKeyArn: '',
  expectedBucketOwner: '',
  message: ''
};

export default function OrgInfrastructureSettings() {
  const askConfirm = useConfirm();
  const toast = useToast();
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [kind, setKind] = useState<ChangeKind | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  // The password lives only in this field until it is sent; it is cleared right after.
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [formError, setFormError] = useState('');

  const apply = useCallback((r: State | { error: string }) => {
    if ('error' in r) setError(r.error);
    else {
      setError('');
      setState(r);
    }
  }, []);
  const reload = useCallback(() => fetchState().then(apply), [apply]);
  useEffect(() => {
    let live = true;
    fetchState().then((r) => live && apply(r));
    return () => {
      live = false;
    };
  }, [apply]);

  const set = (k: keyof typeof EMPTY_FORM) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  function openRequest(k: ChangeKind, value?: string) {
    setKind(k);
    setFormError('');
    setPassword('');
    setConfirm('');
    setForm({
      ...EMPTY_FORM,
      provider: k === 'database' && value ? (value as DatabaseProvider) : EMPTY_FORM.provider,
      storageMode: k === 'storage' && value ? (value as StorageMode) : EMPTY_FORM.storageMode
    });
  }

  async function post(url: string, body: unknown): Promise<Record<string, unknown> | null> {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      toast.error(String(data.error || 'Something went wrong.'));
      return null;
    }
    return data;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!kind) return;
    const needsPassword = kind === 'database_password' || (kind === 'database' && form.provider !== 'nanta_managed');
    if (needsPassword && password !== confirm) {
      setFormError('The two passwords do not match.');
      return;
    }
    setBusy('submit');
    setFormError('');
    const details =
      kind === 'database'
        ? { provider: form.provider, host: form.host, port: Number(form.port), databaseName: form.databaseName, username: form.username, tlsMode: form.tlsMode, allowPrivateNetwork: form.allowPrivateNetwork }
        : kind === 'storage'
          ? { mode: form.storageMode, bucket: form.bucket, region: form.region, prefix: form.prefix, kmsKeyArn: form.kmsKeyArn, expectedBucketOwner: form.expectedBucketOwner }
          : {};
    const response = await fetch('/api/settings/infrastructure/requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, details, message: form.message, password: needsPassword ? password : undefined })
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    setPassword('');
    setConfirm('');
    setBusy('');
    if (!response.ok) {
      setFormError(String(data.error || 'Something went wrong.'));
      return;
    }
    setKind(null);
    toast.success('Request sent to NANTA TECH.');
    await reload();
  }

  async function requestAction(r: ChangeRequestView, action: 'cancel' | 'test') {
    if (action === 'cancel' && !(await askConfirm({ title: 'Cancel this request?', message: 'A submitted password is destroyed.', confirmLabel: 'Cancel request', cancelLabel: 'Keep it', danger: true }))) return;
    setBusy(`${action}:${r.id}`);
    const data = await post(`/api/settings/infrastructure/requests/${r.id}`, { action });
    setBusy('');
    if (data && action === 'test') {
      const result = data.result as { ok: boolean; message: string };
      if (result.ok) toast.success('Connection works.');
      else toast.error(`Connection failed: ${result.message}`);
    }
    await reload();
  }

  async function verify(target: 'database' | 'storage') {
    setBusy(`verify:${target}`);
    const data = await post('/api/settings/infrastructure/verify', { target });
    setBusy('');
    if (data) {
      if (data.ok) toast.success('Verified: the connection works.');
      else toast.error('The check failed. See the last check for details, or contact NANTA TECH.');
    }
    await reload();
  }

  if (!state) return error ? <div className={s.error}>{error}</div> : <div className={s.muted}>Loading…</div>;
  const { view, requests } = state;
  const open = requests.filter((r) => r.status === 'submitted');
  const waiting = (k: ChangeKind) => open.some((r) => r.kind === k);
  const needsPassword = kind === 'database_password' || (kind === 'database' && form.provider !== 'nanta_managed');
  const privateAllowed = form.provider === 'on_prem' || form.provider === 'customer_managed';

  return (
    <div className={s.page}>
      {error && <div className={s.error}>{error}</div>}

      <section className={calcStyles.sectionPanel}>
        <div className={s.head}>
          <div>
            <h2 className={calcStyles.h2}>{view.deployment.label}</h2>
            <div className={s.muted}>{view.deployment.detail}</div>
          </div>
          <HealthChip health={view.health} />
        </div>
        {view.database.migration && (
          <div className={s.notice}>
            Your data is being moved to its dedicated database ({view.database.migration.step}, started {fmt(view.database.migration.startedAt)}). You can keep working; saving may
            pause for a few minutes.
          </div>
        )}
      </section>

      <div className={s.grid}>
        <section className={calcStyles.sectionPanel}>
          <div className={s.head}>
            <h2 className={calcStyles.h2}>Database</h2>
            <HealthChip health={view.database.health} />
          </div>
          <dl className={s.facts}>
            <dt>Engine</dt><dd>{view.database.engine}</dd>
            <dt>Provider</dt><dd>{view.database.provider}</dd>
            {view.database.location && (<><dt>Location</dt><dd>{view.database.location}</dd></>)}
            <dt>Status</dt><dd>{view.database.status}</dd>
            {view.database.tls && (<><dt>In transit</dt><dd>{view.database.tls}</dd></>)}
            {view.database.schemaCurrent !== null && (<><dt>Schema</dt><dd>{view.database.schemaCurrent ? 'Up to date' : 'Behind — NANTA TECH updates it'}</dd></>)}
            {view.database.canVerify && (<><dt>Last check</dt><dd><LastCheck check={view.database.lastCheck} /></dd></>)}
          </dl>
          {view.database.canVerify && (
            <div className={s.row} style={{ marginTop: 12 }}>
              <CommonButton size="sm" loading={busy === 'verify:database'} disabled={!!busy} onClick={() => verify('database')}>Verify connection</CommonButton>
              {view.database.customerOwned && !waiting('database_password') && (
                <CommonButton size="sm" variant="ghost" disabled={!!busy} onClick={() => openRequest('database_password')}>Rotate password</CommonButton>
              )}
            </div>
          )}
        </section>

        <section className={calcStyles.sectionPanel}>
          <div className={s.head}>
            <h2 className={calcStyles.h2}>File storage</h2>
            <HealthChip health={view.storage.health} />
          </div>
          <dl className={s.facts}>
            <dt>Provider</dt><dd>{view.storage.provider}</dd>
            {view.storage.bucket && (<><dt>Bucket</dt><dd>{view.storage.bucket}</dd></>)}
            {view.storage.region && (<><dt>Region</dt><dd>{view.storage.region}</dd></>)}
            {view.storage.awsAccount && (<><dt>AWS account</dt><dd>{view.storage.awsAccount}</dd></>)}
            <dt>At rest</dt><dd>{view.storage.encryption}</dd>
            <dt>Status</dt><dd>{view.storage.status}</dd>
            {view.storage.canVerify && (<><dt>Last check</dt><dd><LastCheck check={view.storage.lastCheck} /></dd></>)}
          </dl>
          {view.storage.canVerify && (
            <div className={s.row} style={{ marginTop: 12 }}>
              <CommonButton size="sm" loading={busy === 'verify:storage'} disabled={!!busy} onClick={() => verify('storage')}>Verify storage</CommonButton>
            </div>
          )}
        </section>
      </div>

      {view.storage.setup && (
        <section className={calcStyles.sectionPanel}>
          <h2 className={calcStyles.h2}>Set up your S3 bucket</h2>
          <div className={s.muted}>NANTA TECH approved your bucket. Do these in your AWS account, then press Verify storage. Nothing is stored there until NANTA TECH activates it.</div>
          <ol className={s.steps}>
            <li>
              Add this <strong>bucket policy</strong> (it lets NANTA TECH read and write one folder only, over HTTPS only):
              {view.storage.setup.bucketPolicy ? <pre className={s.code}>{view.storage.setup.bucketPolicy}</pre> : <div className={s.muted}>Ask NANTA TECH for the policy (their S3 identity is not configured yet).</div>}
            </li>
            {view.storage.setup.kmsKeyPolicyStatement && (
              <li>
                Add this statement to your <strong>KMS key policy</strong>:
                <pre className={s.code}>{view.storage.setup.kmsKeyPolicyStatement}</pre>
              </li>
            )}
            <li>
              Upload an object named <code>{view.storage.setup.ownershipObjectKey}</code> whose content is exactly:
              <pre className={s.code}>{view.storage.setup.ownershipToken}</pre>
              It proves the bucket is yours. Keep it there.
            </li>
            <li>Press <strong>Verify storage</strong> above.</li>
          </ol>
        </section>
      )}

      <div className={s.grid}>
        <section className={calcStyles.sectionPanel}>
          <h2 className={calcStyles.h2}>Usage</h2>
          {view.usage.pending && <div className={s.muted}>Being calculated — refresh in a minute.</div>}
          <dl className={s.facts}>
            {view.usage.database && (<><dt>Database</dt><dd>{view.usage.database.rows.toLocaleString('en-IN')} records · {bytes(view.usage.database.bytes)}<div className={s.muted}>as of {fmt(view.usage.database.asOf)}</div></dd></>)}
            {view.usage.files && (
              <>
                <dt>Files</dt>
                <dd>
                  {view.usage.files.files.toLocaleString('en-IN')} files · {bytes(view.usage.files.bytes)}
                  <div className={s.muted}>as of {fmt(view.usage.files.asOf)}{view.usage.files.note ? ` — ${view.usage.files.note}` : ''}</div>
                </dd>
              </>
            )}
          </dl>
        </section>
        <section className={calcStyles.sectionPanel}>
          <h2 className={calcStyles.h2}>Backups</h2>
          <div className={s.muted}>{view.backups.responsibility}</div>
        </section>
      </div>

      <section className={calcStyles.sectionPanel}>
        <h2 className={calcStyles.h2}>Where your data is kept</h2>
        <table className={s.table}>
          <tbody>
            {view.residency.map((r) => (
              <tr key={r.data}><th>{r.data}</th><td>{r.location}</td></tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className={calcStyles.sectionPanel}>
        <h2 className={calcStyles.h2}>Options</h2>
        <div className={s.muted}>Ask NANTA TECH for a change. Only NANTA TECH approves and switches anything over; your data is copied and verified before any move.</div>
        <div className={s.options} style={{ marginTop: 10 }}>
          {view.options.map((o) => (
            <div key={o.key} className={s.option}>
              <strong>{o.label}</strong>
              <span className={s.muted}>{o.detail}</span>
              {o.current ? (
                <span className={`${s.chip} ${s.ok}`} style={{ alignSelf: 'flex-start' }}>Current</span>
              ) : (
                <CommonButton size="sm" variant="outlined" disabled={waiting(o.requestKind) || !!busy} onClick={() => openRequest(o.requestKind, o.requestValue)}>
                  {waiting(o.requestKind) ? 'Request waiting' : 'Request'}
                </CommonButton>
              )}
            </div>
          ))}
        </div>
        <div className={s.row} style={{ marginTop: 10 }}>
          <CommonButton size="sm" variant="ghost" disabled={waiting('other') || !!busy} onClick={() => openRequest('other')}>Something else…</CommonButton>
        </div>
      </section>

      {kind && (
        <section className={calcStyles.sectionPanel}>
          <h2 className={calcStyles.h2}>New request — {CHANGE_KIND_LABELS[kind]}</h2>
          <form onSubmit={submit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {kind === 'database' && (
              <div className={s.fieldGrid}>
                <div>
                  <label className={s.label} htmlFor="r-provider">Database</label>
                  <Select id="r-provider" value={form.provider} onChange={set('provider')}>
                    {REQUESTABLE_PROVIDERS.map((p) => <option key={p} value={p}>{PROVIDER_LABELS[p]}</option>)}
                  </Select>
                </div>
                {form.provider !== 'nanta_managed' && (
                  <>
                    <div><label className={s.label} htmlFor="r-host">Host</label><input id="r-host" className={calcStyles.formControl} value={form.host} onChange={set('host')} autoComplete="off" placeholder="mydb.abc123.ap-south-1.rds.amazonaws.com" /></div>
                    <div><label className={s.label} htmlFor="r-port">Port</label><input id="r-port" className={calcStyles.formControl} inputMode="numeric" value={form.port} onChange={set('port')} /></div>
                    <div><label className={s.label} htmlFor="r-db">Database name</label><input id="r-db" className={calcStyles.formControl} value={form.databaseName} onChange={set('databaseName')} autoComplete="off" /></div>
                    <div><label className={s.label} htmlFor="r-user">User</label><input id="r-user" className={calcStyles.formControl} value={form.username} onChange={set('username')} autoComplete="off" /></div>
                    <div>
                      <label className={s.label} htmlFor="r-tls">Encryption</label>
                      <Select id="r-tls" value={form.tlsMode} onChange={set('tlsMode')}>
                        {TLS_MODES.map((m) => <option key={m} value={m}>{TLS_LABELS[m]}</option>)}
                      </Select>
                    </div>
                    {privateAllowed && (
                      <label className={s.check}>
                        <input type="checkbox" checked={form.allowPrivateNetwork} onChange={(e) => setForm((f) => ({ ...f, allowPrivateNetwork: e.target.checked }))} />
                        Reached over a VPN or private link (agreed with NANTA TECH)
                      </label>
                    )}
                  </>
                )}
              </div>
            )}
            {kind === 'storage' && (
              <div className={s.fieldGrid}>
                <div>
                  <label className={s.label} htmlFor="r-mode">Storage</label>
                  <Select id="r-mode" value={form.storageMode} onChange={set('storageMode')}>
                    {REQUESTABLE_STORAGE.map((m) => <option key={m} value={m}>{STORAGE_MODE_LABELS[m]}</option>)}
                  </Select>
                </div>
                {form.storageMode === 'customer_s3' && (
                  <>
                    <div><label className={s.label} htmlFor="r-bucket">Bucket name</label><input id="r-bucket" className={calcStyles.formControl} value={form.bucket} onChange={set('bucket')} autoComplete="off" /></div>
                    <div><label className={s.label} htmlFor="r-region">Region</label><input id="r-region" className={calcStyles.formControl} value={form.region} onChange={set('region')} placeholder="ap-south-1" autoComplete="off" /></div>
                    <div><label className={s.label} htmlFor="r-prefix">Folder (optional)</label><input id="r-prefix" className={calcStyles.formControl} value={form.prefix} onChange={set('prefix')} placeholder="matrixiq/" autoComplete="off" /></div>
                    <div><label className={s.label} htmlFor="r-account">Your AWS account ID</label><input id="r-account" className={calcStyles.formControl} inputMode="numeric" value={form.expectedBucketOwner} onChange={set('expectedBucketOwner')} autoComplete="off" /></div>
                    <div><label className={s.label} htmlFor="r-kms">KMS key ARN (optional)</label><input id="r-kms" className={calcStyles.formControl} value={form.kmsKeyArn} onChange={set('kmsKeyArn')} autoComplete="off" /></div>
                  </>
                )}
              </div>
            )}
            {needsPassword && (
              <div className={s.fieldGrid}>
                <div><label className={s.label} htmlFor="r-pass">Database password</label><input id="r-pass" type="password" className={calcStyles.formControl} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></div>
                <div><label className={s.label} htmlFor="r-pass2">Repeat password</label><input id="r-pass2" type="password" className={calcStyles.formControl} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" /></div>
                <div className={s.muted} style={{ gridColumn: '1 / -1' }}>
                  {view.vaultAvailable
                    ? 'The password is encrypted the moment it arrives and never shown again — not to you, not to NANTA TECH. Use a database user that can reach only this database.'
                    : 'Passwords cannot be accepted right now (the secure vault is not configured). Contact NANTA TECH.'}
                </div>
              </div>
            )}
            <div>
              <label className={s.label} htmlFor="r-msg">{kind === 'other' ? 'What do you need?' : 'Note for NANTA TECH (optional)'}</label>
              <textarea id="r-msg" className={calcStyles.formControl} rows={3} value={form.message} onChange={set('message')} maxLength={2000} />
            </div>
            {formError && <div className={s.error}>{formError}</div>}
            <div className={s.row}>
              <CommonButton type="submit" variant="primary" loading={busy === 'submit'} disabled={!!busy || (needsPassword && !view.vaultAvailable)}>Send request</CommonButton>
              <CommonButton variant="ghost" disabled={!!busy} onClick={() => { setKind(null); setPassword(''); setConfirm(''); }}>Close</CommonButton>
            </div>
          </form>
        </section>
      )}

      {requests.length > 0 && (
        <section className={calcStyles.sectionPanel}>
          <h2 className={calcStyles.h2}>Your requests</h2>
          <table className={s.table}>
            <thead><tr><th>Requested</th><th>What</th><th>Status</th><th>Connection test</th><th /></tr></thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td className={s.muted}>{fmt(r.createdAt)}<div>{r.submittedBy.replace(/^org user /, '')}</div></td>
                  <td>
                    <strong>{CHANGE_KIND_LABELS[r.kind]}</strong>
                    <div>{describeRequest(r)}</div>
                    {r.passwordSubmitted && <div className={s.muted}>Password submitted (encrypted)</div>}
                    {r.message && <div className={s.muted}>{r.message}</div>}
                  </td>
                  <td>
                    <span className={`${s.chip} ${r.status === 'approved' ? s.ok : r.status === 'rejected' ? s.bad : r.status === 'submitted' ? s.warn : ''}`}>{CHANGE_STATUS_LABELS[r.status]}</span>
                    {r.decisionNote && <div className={s.muted}>{r.decisionNote}</div>}
                  </td>
                  <td>{r.lastTest ? <>{r.lastTest.ok ? 'Works' : 'Failed'} · {fmt(r.lastTest.at)}{!r.lastTest.ok && <div className={s.muted}>{r.lastTest.message}</div>}</> : '—'}</td>
                  <td>
                    {r.status === 'submitted' && (
                      <div className={s.row}>
                        {r.testable && <CommonButton size="sm" loading={busy === `test:${r.id}`} disabled={!!busy} onClick={() => requestAction(r, 'test')}>Test</CommonButton>}
                        <CommonButton size="sm" variant="ghost" loading={busy === `cancel:${r.id}`} disabled={!!busy} onClick={() => requestAction(r, 'cancel')}>Cancel</CommonButton>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
