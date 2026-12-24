'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import Select from '@/components/ui/Select';
import { OWNERSHIP_OBJECT, STORAGE_MODES, STORAGE_MODE_LABELS, STORAGE_STATUS_LABELS, type StorageMode } from '@/lib/infrastructure/storageConfigShared';
import type { StorageSetup } from '@/lib/infrastructure/storageSetup';
import styles from './platform.module.css';
import { fetchWithStepUp } from '@/lib/platform/stepUpClient';
import { useConfirm } from '@/components/ui/ConfirmDialog';

// Platform → Organization → Infrastructure → File storage: where this
// organization's NEW files are written — the shared store, a NANTA-owned
// bucket for it, or a bucket in the customer's own AWS account. Set up as ten
// steps; nothing here moves existing files (they stay readable where they are).

function fmt(at: string | null): string {
  return at ? new Date(at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children?: React.ReactNode }) {
  return (
    <li style={{ display: 'grid', gridTemplateColumns: '28px 1fr', gap: 10, padding: '10px 0', borderTop: n === 1 ? 'none' : '1px solid var(--border, #eee)' }}>
      <span
        aria-label={done ? 'done' : 'to do'}
        style={{
          width: 24, height: 24, borderRadius: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 600,
          background: done ? '#16a34a' : '#e5e7eb', color: done ? '#fff' : '#374151'
        }}
      >
        {done ? '✓' : n}
      </span>
      <div>
        <strong style={{ fontSize: 14 }}>{title}</strong>
        {children && <div style={{ marginTop: 6, fontSize: 13 }}>{children}</div>}
      </div>
    </li>
  );
}

export default function OrgStorageSection({ orgId, setup, canEdit }: { orgId: string; setup: StorageSetup; canEdit: boolean }) {
  const confirm = useConfirm();
  const router = useRouter();
  const { config } = setup;
  const configured = config.mode !== 'shared' && config.version > 0;
  const testedOk = configured && config.lastCheckOk === true && config.lastCheckVersion === config.version;
  const [form, setForm] = useState({
    mode: config.mode as StorageMode,
    bucket: config.bucket ?? '',
    region: config.region ?? '',
    prefix: config.prefix,
    kmsKeyArn: config.kmsKeyArn ?? '',
    expectedBucketOwner: config.expectedBucketOwner ?? ''
  });
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'activate' | 'disable'>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const editable = canEdit && !config.locked;

  async function call(path: string, method: string, body: unknown, kind: typeof busy): Promise<Record<string, unknown> | null> {
    setBusy(kind);
    setError('');
    setNotice('');
    const response = await fetchWithStepUp(`/api/platform/organizations/${orgId}/infrastructure/storage${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    setBusy('');
    if (!response.ok) {
      setError(String(data?.error || 'Something went wrong.'));
      return null;
    }
    return data;
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (await call('', 'PUT', form, 'save')) {
      setNotice('Saved.');
      router.refresh();
    }
  }

  async function test() {
    const data = await call('/test', 'POST', {}, 'test');
    if (!data) return;
    const outcome = data.outcome as { ok: boolean; message: string };
    if (outcome.ok) setNotice(outcome.message);
    else setError(`Storage test failed: ${outcome.message}`);
    router.refresh();
  }

  async function activate() {
    if (!(await confirm({ title: 'Use this bucket?', message: 'From now on, new files of this organization are stored in this bucket. Existing files stay where they are and remain readable.', confirmLabel: 'Use this bucket' }))) return;
    if (await call('/activate', 'POST', {}, 'activate')) router.refresh();
  }

  async function disable() {
    if (!(await confirm({ title: 'Stop using this bucket?', message: 'New files go back to the shared store. Files already in this bucket stay readable.', confirmLabel: 'Stop using it', danger: true }))) return;
    if (await call('/disable', 'POST', {}, 'disable')) router.refresh();
  }

  const customer = form.mode === 'customer_s3';

  return (
    <>
      <section className={styles.card} style={{ padding: '14px 20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <strong>File storage</strong>
            <div className={styles.muted} style={{ fontSize: 13, marginTop: 4 }}>
              {config.mode === 'shared' || !configured
                ? 'Shared NANTA storage (default).'
                : `${STORAGE_MODE_LABELS[config.mode]} · s3://${config.bucket}/${config.prefix} · ${config.region}`}
            </div>
            {configured && (
              <div className={styles.inlineRow} style={{ marginTop: 8, flexWrap: 'wrap' }}>
                <span className={styles.chip}>{STORAGE_STATUS_LABELS[config.status]}</span>
                <span className={styles.chip}>Encryption: {config.kmsKeyArn ? 'SSE-KMS' : 'SSE-S3'}</span>
                <span className={styles.chip}>Config v{config.version}</span>
                {config.locked && <span className={styles.chip}>Location locked (holds files)</span>}
              </div>
            )}
          </div>
          {canEdit && configured && (
            <div className={styles.inlineRow}>
              <button type="button" className={styles.secondary} onClick={test} disabled={!!busy}>{busy === 'test' ? 'Testing…' : 'Test storage'}</button>
              {config.status !== 'active' && (
                <button type="button" className={styles.primary} onClick={activate} disabled={!!busy || !testedOk}>{busy === 'activate' ? 'Activating…' : 'Activate'}</button>
              )}
              {config.status === 'active' && (
                <button type="button" className={styles.secondary} onClick={disable} disabled={!!busy}>{busy === 'disable' ? 'Saving…' : 'Disable'}</button>
              )}
            </div>
          )}
        </div>

        {(error || notice) && (
          <div style={{ marginTop: 10 }}>
            {error && <div className={styles.error}>{error}</div>}
            {notice && <div className={styles.hint}>{notice}</div>}
          </div>
        )}
        {!setup.credentialsConfigured && (
          <div className={styles.error} style={{ marginTop: 10 }}>NANTA’s S3 credentials (AWS_S3_ACCESS_KEY_ID / AWS_S3_SECRET_ACCESS_KEY) are not set on this server, so no bucket can be tested or used.</div>
        )}
        {!setup.routingEnabled && (
          <div className={styles.hint} style={{ marginTop: 10 }}>Per-organization storage routing (ORG_STORAGE_ROUTING) is off on this server: an active location is not used until it is turned on.</div>
        )}

        <form onSubmit={save} noValidate>
          <ol style={{ listStyle: 'none', padding: 0, margin: '14px 0 0' }}>
            <Step n={1} done={configured} title="Where new files are stored">
              <Select id="st-mode" value={form.mode} onChange={set('mode')} disabled={!editable}>
                {STORAGE_MODES.map((m) => <option key={m} value={m}>{STORAGE_MODE_LABELS[m]}</option>)}
              </Select>
            </Step>
            {form.mode !== 'shared' && (
              <>
                <Step n={2} done={!!config.bucket} title="Bucket and region">
                  <div className={styles.form} style={{ padding: 0 }}>
                    <div className={styles.field}><label htmlFor="st-bucket">Bucket name</label><input id="st-bucket" value={form.bucket} onChange={set('bucket')} disabled={!editable} placeholder="acme-matrixiq-files" autoComplete="off" /></div>
                    <div className={styles.field}><label htmlFor="st-region">Region</label><input id="st-region" value={form.region} onChange={set('region')} disabled={!editable} placeholder="ap-south-1" autoComplete="off" /></div>
                  </div>
                </Step>
                <Step n={3} done={configured} title="Folder prefix (optional)">
                  <input id="st-prefix" aria-label="Folder prefix" value={form.prefix} onChange={set('prefix')} disabled={!editable} placeholder="matrixiq/" autoComplete="off" />
                  <div className={styles.muted}>Files are stored under this folder. NANTA’s access is limited to it.</div>
                </Step>
                <Step n={4} done={!!config.expectedBucketOwner || (configured && !customer)} title={customer ? 'Bucket owner — customer’s AWS account ID' : 'Bucket owner AWS account ID (recommended)'}>
                  <input id="st-owner" aria-label="AWS account ID" value={form.expectedBucketOwner} onChange={set('expectedBucketOwner')} disabled={!editable} inputMode="numeric" placeholder="123456789012" autoComplete="off" />
                  <div className={styles.muted}>Sent with every request: a bucket of the same name in any other account is refused.</div>
                </Step>
                <Step n={5} done={configured} title="Encryption">
                  <input id="st-kms" aria-label="KMS key ARN" value={form.kmsKeyArn} onChange={set('kmsKeyArn')} disabled={!editable} placeholder="arn:aws:kms:ap-south-1:123456789012:key/… (empty = SSE-S3)" autoComplete="off" style={{ width: '100%' }} />
                  <div className={styles.muted}>Every file is encrypted at rest: with this KMS key (SSE-KMS), or with S3-managed keys when empty.</div>
                </Step>
              </>
            )}
            <Step n={form.mode === 'shared' ? 2 : 6} done={configured && form.mode === config.mode} title="Save the configuration">
              {editable ? (
                <button type="submit" className={styles.primary} disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
              ) : config.locked ? (
                <span className={styles.muted}>This location already holds files and can’t be changed. Moving files elsewhere is a managed migration.</span>
              ) : (
                <span className={styles.muted}>Only platform owners can change storage.</span>
              )}
            </Step>
            {configured && (
              <>
                <Step n={7} done={testedOk} title={config.mode === 'customer_s3' ? 'Customer applies the bucket policy (and KMS key policy)' : 'Apply the bucket policy (and KMS key policy)'}>
                  {setup.policy ? (
                    <>
                      <div className={styles.muted}>Grants NANTA’s principal read/write on this prefix and listing of this organization’s own folder only (to move its files back) — no bucket settings — and refuses plain HTTP.</div>
                      <pre className={styles.code} style={{ whiteSpace: 'pre', overflowX: 'auto', maxHeight: 260, marginTop: 6 }}>{setup.policy.bucketPolicy}</pre>
                      {setup.policy.kmsKeyPolicyStatement && (
                        <>
                          <div className={styles.muted} style={{ marginTop: 6 }}>Add this statement to the KMS key’s policy:</div>
                          <pre className={styles.code} style={{ whiteSpace: 'pre', overflowX: 'auto', maxHeight: 200, marginTop: 6 }}>{setup.policy.kmsKeyPolicyStatement}</pre>
                        </>
                      )}
                    </>
                  ) : (
                    <span className={styles.muted}>Set AWS_S3_PRINCIPAL_ARN (NANTA’s IAM user or role ARN) on the server to generate the policy here.</span>
                  )}
                </Step>
                {config.mode === 'customer_s3' && (
                  <Step n={8} done={testedOk} title="Customer proves ownership of the bucket">
                    Create the object <span className={styles.code}>{config.prefix}{OWNERSHIP_OBJECT}</span> in the bucket containing exactly:
                    <pre className={styles.code} style={{ marginTop: 6 }}>{config.ownershipToken}</pre>
                    <span className={styles.muted}>This ties the bucket to this organization. Without it the test fails.</span>
                  </Step>
                )}
                <Step n={9} done={testedOk} title="Test storage">
                  {testedOk ? `Passed ${fmt(config.lastCheckedAt)}.` : config.lastCheckOk === false ? 'Last test failed — see the history below.' : 'Press “Test storage” above: ownership, encrypted write, read back and delete.'}
                </Step>
                <Step n={10} done={config.status === 'active'} title="Activate">
                  {config.status === 'active'
                    ? `Active since ${fmt(config.activatedAt)}. New files go here; older files remain readable where they are.`
                    : 'After a successful test (within 24 hours), press “Activate”. Existing files are not moved.'}
                </Step>
              </>
            )}
          </ol>
        </form>
      </section>

      {setup.checks.length > 0 && (
        <section className={styles.card}>
          <table className={styles.table}>
            <thead><tr><th>When</th><th>Result</th><th>Latency</th><th>By</th><th>Message</th></tr></thead>
            <tbody>
              {setup.checks.map((c) => (
                <tr key={c.id}>
                  <td className={styles.muted}>{fmt(c.checkedAt)}</td>
                  <td>{c.ok ? 'OK' : 'Failed'}</td>
                  <td>{c.latencyMs != null ? `${c.latencyMs} ms` : '—'}</td>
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
