'use client';

import { useCallback, useEffect, useState } from 'react';
import { Globe, KeyRound, Pencil, Plug, Plus, Trash2 } from 'lucide-react';
import AppShell from '@/components/AppShell';
import Modal, { ModalCancelButton, ModalOkButton } from '@/components/ui/Modal';
import CommonButton from '@/components/ui/CommonButton';
import ErrorState from '@/components/ui/ErrorState';
import { SkeletonCards } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import type { HiringAccess } from '@/lib/hiring/access';
import type { ConnectorRecord } from '@/lib/hiring/connectorStore';
import type { ConnectorDefinition } from '@/lib/hiring/connectors';
import HiringNav from './HiringNav';
import { Pill } from './Pills';
import { CopyField } from './jobUi';
import { errorMessage, formatDateTime, hx, relativeTime } from './hiringApi';
import s from './hiring.module.css';

interface Payload {
  definitions: ConnectorDefinition[];
  connectors: ConnectorRecord[];
  origin: string;
  openJobs: { id: string; slug: string; title: string; job_code: string; applications: number }[];
}

export default function HiringConnectorsView({ access }: { access: HiringAccess }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ConnectorRecord | 'new' | null>(null);
  const [newKey, setNewKey] = useState<{ connector: ConnectorRecord; apiKey: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await hx<Payload>('/api/hr/hiring/connectors');
      setData(res);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- every setState in load() follows an await
    load();
  }, [load]);

  async function toggle(c: ConnectorRecord) {
    const to = c.status === 'connected' ? 'disconnected' : 'connected';
    if (to === 'disconnected' && !(await confirm({ message: `Disconnect ${c.name}? Its job feed, widget and API stop working until you reconnect it.`, danger: true, confirmLabel: 'Disconnect' }))) return;
    try {
      await hx(`/api/hr/hiring/connectors/${c.id}`, { method: 'PATCH', json: { status: to } });
      toast.success(to === 'connected' ? 'Connected' : 'Disconnected');
      await load();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  async function rotate(c: ConnectorRecord) {
    if (c.has_api_key && !(await confirm({ message: 'Generate a new API key? The current key stops working immediately — update your website server with the new one.', confirmLabel: 'Generate new key', danger: true }))) return;
    try {
      setNewKey(await hx<{ connector: ConnectorRecord; apiKey: string }>(`/api/hr/hiring/connectors/${c.id}/key`, { method: 'POST' }));
      await load();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  async function revoke(c: ConnectorRecord) {
    if (!(await confirm({ message: 'Revoke the API key? Server submissions using it are refused from now on.', danger: true, confirmLabel: 'Revoke' }))) return;
    try {
      await hx(`/api/hr/hiring/connectors/${c.id}/key`, { method: 'DELETE' });
      toast.success('API key revoked');
      await load();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  async function remove(c: ConnectorRecord) {
    if (!(await confirm({ message: `Delete ${c.name}? Its links and key stop working. Applications already received are kept.`, danger: true, confirmLabel: 'Delete' }))) return;
    try {
      await hx(`/api/hr/hiring/connectors/${c.id}`, { method: 'DELETE' });
      toast.success('Connector deleted');
      await load();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  return (
    <AppShell
      title="Connectors"
      subtitle="Where applications come from"
    >
      <HiringNav
        access={access}
        action={<CommonButton size="sm" variant="primary" leadingIcon={<Plus size={16} />} onClick={() => setEditing('new')} disabled={!data}>Connect a website</CommonButton>}
      />
      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : !data ? (
        <SkeletonCards count={4} />
      ) : (
        <div className={s.stack}>
          <section className={s.card}>
            <div className={s.cardHead}>
              <div>
                <h2 className={s.cardTitle}><Globe size={14} aria-hidden /> MatrixIQ careers page</h2>
                <p className={s.cardSub}>Always available: every active job is listed here and each has its own application link.</p>
              </div>
              <CommonButton size="sm" variant="outlined" native href="/careers" target="_blank" rel="noopener">Open</CommonButton>
            </div>
            <CopyField label="Careers page link" value={`${data.origin}/careers`} />
          </section>

          {data.connectors.map((c) => (
            <WebsiteConnectorCard key={c.id} connector={c} data={data} onEdit={() => setEditing(c)} onToggle={() => toggle(c)} onRotate={() => rotate(c)} onRevoke={() => revoke(c)} onDelete={() => remove(c)} />
          ))}

          <section>
            <h2 className={s.cardTitle} style={{ marginBottom: 10 }}>Available connectors</h2>
            <div className={s.connectorGrid}>
              {data.definitions.map((d) => (
                <div key={d.type} className={s.card}>
                  <div className={s.cardHead}>
                    <h3 className={s.cardTitle}><Plug size={14} aria-hidden /> {d.name}</h3>
                    {d.implemented ? <Pill tone="success">Available</Pill> : <Pill>Not yet available</Pill>}
                  </div>
                  <p className={s.small} style={{ margin: 0 }}>{d.description}</p>
                  {!d.implemented && d.requirements ? <p className={s.muted} style={{ marginTop: 8 }}>Needs: {d.requirements}</p> : null}
                  {d.implemented ? (
                    <div style={{ marginTop: 10 }}>
                      <CommonButton size="sm" variant="outlined" leadingIcon={<Plus size={14} />} onClick={() => setEditing('new')}>Connect</CommonButton>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
      {editing ? (
        <ConnectorModal
          connector={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            toast.success('Connector saved');
            await load();
          }}
        />
      ) : null}
      {newKey ? (
        <Modal title="Your new API key" ariaLabel="New API key" onClose={() => setNewKey(null)} footer={<ModalOkButton onClick={() => setNewKey(null)}>I have stored it</ModalOkButton>}>
          <div className={s.form}>
            <div className={`${s.notice} ${s.noticeWarn}`}>Copy it now — it is shown only once. Store it on your website&apos;s server (for example as an environment variable). Never put it in browser code.</div>
            <CopyField label="API key" value={newKey.apiKey} />
          </div>
        </Modal>
      ) : null}
    </AppShell>
  );
}

function WebsiteConnectorCard({
  connector: c,
  data,
  onEdit,
  onToggle,
  onRotate,
  onRevoke,
  onDelete
}: {
  connector: ConnectorRecord;
  data: Payload;
  onEdit: () => void;
  onToggle: () => void;
  onRotate: () => void;
  onRevoke: () => void;
  onDelete: () => void;
}) {
  const origin = data.origin;
  const widget = `<div id="matrixiq-careers"></div>\n<script src="${origin}/api/public/careers/widget.js" data-connector="${c.public_id}" async></script>`;
  const feed = `${origin}/api/public/careers/jobs?c=${c.public_id}`;
  const sampleSlug = data.openJobs[0]?.slug || '<job-slug>';
  const curl = `curl -X POST "${origin}/api/public/careers/applications" \\\n  -H "Authorization: Bearer $MATRIXIQ_HIRING_KEY" \\\n  -F job=${sampleSlug} \\\n  -F first_name=Asha -F last_name=Patel \\\n  -F email=asha@example.com -F phone=+919800000000 \\\n  -F consent=true \\\n  -F resume=@resume.pdf`;
  const formPost = `<form method="post" enctype="multipart/form-data"\n      action="${origin}/api/public/careers/jobs/${sampleSlug}/apply?src=${c.public_id}">\n  <input name="first_name" required> <input name="last_name">\n  <input name="email" type="email" required> <input name="phone" required>\n  <input name="resume" type="file" accept=".pdf,.doc,.docx" required>\n  <label><input type="checkbox" name="consent" required> I agree…</label>\n  <button>Apply</button>\n</form>`;
  const connected = c.status === 'connected';

  return (
    <section className={s.card}>
      <div className={s.cardHead}>
        <div>
          <h2 className={s.cardTitle}><Globe size={14} aria-hidden /> {c.name} {connected ? <Pill tone="success">Connected</Pill> : <Pill tone="danger">Disconnected</Pill>}</h2>
          <p className={s.cardSub}>{c.website_url || 'No website address set'} · connector id <span className={s.inlineCode}>{c.public_id}</span></p>
        </div>
        <div className={s.actions}>
          <CommonButton size="sm" variant="outlined" leadingIcon={<Pencil size={14} />} onClick={onEdit}>Edit</CommonButton>
          <CommonButton size="sm" variant={connected ? 'ghost' : 'primary'} onClick={onToggle}>{connected ? 'Disconnect' : 'Reconnect'}</CommonButton>
          <CommonButton size="sm" variant="ghost" leadingIcon={<Trash2 size={14} />} onClick={onDelete} aria-label={`Delete ${c.name}`}>Delete</CommonButton>
        </div>
      </div>

      <div className={s.grid3} style={{ marginBottom: 14 }}>
        <div>
          <div className={s.muted}>Job feed last read</div>
          <strong title={formatDateTime(c.last_feed_at)}>{c.last_feed_at ? relativeTime(c.last_feed_at) : 'Never'}</strong>
        </div>
        <div>
          <div className={s.muted}>Last application received</div>
          <strong title={formatDateTime(c.last_application_at)}>{c.last_application_at ? relativeTime(c.last_application_at) : 'None yet'}</strong>
        </div>
        <div>
          <div className={s.muted}>Applications from this website</div>
          <strong>{c.applications_count}</strong>
        </div>
      </div>

      <div className={s.stack} style={{ gap: 14 }}>
        <div>
          <h3 className={s.cardTitle} style={{ marginBottom: 4 }}>1. Embed the job list (easiest)</h3>
          <p className={s.muted} style={{ marginBottom: 6 }}>Paste where the jobs should appear. It lists active jobs and links each to its application page; it updates itself when you publish or close a job.</p>
          <CopyField label="Embed code" value={widget} multiline />
        </div>
        <div>
          <h3 className={s.cardTitle} style={{ marginBottom: 4 }}>2. Job feed (JSON) for your own design</h3>
          <p className={s.muted} style={{ marginBottom: 6 }}>Public, read-only: open jobs with their details and application links.</p>
          <CopyField label="Job feed URL" value={feed} />
        </div>
        <div>
          <h3 className={s.cardTitle} style={{ marginBottom: 4 }}>3. Application links</h3>
          <p className={s.muted} style={{ marginBottom: 6 }}>Link each job on your site to its page; applications are credited to this website.</p>
          {data.openJobs.length ? (
            <div className={s.stack} style={{ gap: 6 }}>
              {data.openJobs.map((j) => (
                <div key={j.id}>
                  <div className={s.small} style={{ marginBottom: 2 }}>{j.title} <span className={s.muted}>{j.job_code}</span></div>
                  <CopyField label={`Application link for ${j.title}`} value={`${origin}/careers/${j.slug}?src=${c.public_id}`} />
                </div>
              ))}
            </div>
          ) : (
            <p className={s.muted}>No active jobs. Publish a job to get its link.</p>
          )}
        </div>
        <div>
          <h3 className={s.cardTitle} style={{ marginBottom: 4 }}>4. Your own application form</h3>
          <p className={s.muted} style={{ marginBottom: 6 }}>
            Browser submissions are accepted only from the allowed origins: {c.allowed_origins.length ? c.allowed_origins.map((o) => <span key={o} className={s.inlineCode} style={{ marginRight: 4 }}>{o}</span>) : <strong>none set — edit the connector to add your site</strong>}.
          </p>
          <CopyField label="Form example" value={formPost} multiline />
        </div>
        <div>
          <h3 className={s.cardTitle} style={{ marginBottom: 4 }}><KeyRound size={14} aria-hidden /> 5. Server API</h3>
          <p className={s.muted} style={{ marginBottom: 6 }}>
            For a website that collects applications on its own server. {c.has_api_key ? <>Current key <span className={s.inlineCode}>{c.api_key_prefix}…</span> created {formatDateTime(c.api_key_created_at)}.</> : 'No key yet.'}
          </p>
          <div className={s.actions} style={{ marginBottom: 8 }}>
            <CommonButton size="sm" variant="outlined" leadingIcon={<KeyRound size={14} />} onClick={onRotate} disabled={!connected}>{c.has_api_key ? 'Generate new key' : 'Generate API key'}</CommonButton>
            {c.has_api_key ? <CommonButton size="sm" variant="ghost" onClick={onRevoke}>Revoke key</CommonButton> : null}
          </div>
          <CopyField label="API example" value={curl} multiline />
        </div>
      </div>
    </section>
  );
}

function ConnectorModal({ connector, onClose, onSaved }: { connector: ConnectorRecord | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(connector?.name ?? 'Company website');
  const [website, setWebsite] = useState(connector?.website_url ?? '');
  const [origins, setOrigins] = useState((connector?.allowed_origins ?? []).join('\n'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = { type: 'website', name, website_url: website, allowed_origins: origins };
      if (connector) await hx(`/api/hr/hiring/connectors/${connector.id}`, { method: 'PATCH', json: body });
      else await hx('/api/hr/hiring/connectors', { method: 'POST', json: body });
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={connector ? `Edit ${connector.name}` : 'Connect your website'}
      ariaLabel="Website connector"
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          <ModalCancelButton onClick={onClose} disabled={busy}>Cancel</ModalCancelButton>
          <ModalOkButton onClick={save} disabled={busy}>{busy ? 'Saving…' : connector ? 'Save' : 'Connect'}</ModalOkButton>
        </>
      }
    >
      <div className={s.form}>
        {error ? <div className={`${s.notice} ${s.noticeDanger}`} role="alert">{error}</div> : null}
        <label className={s.field}>
          Name *
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoFocus />
        </label>
        <label className={s.field}>
          Website address
          <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://www.example.com" />
          <span className={s.hint}>Added to the allowed origins automatically.</span>
        </label>
        <label className={s.field}>
          Other allowed origins
          <textarea value={origins} onChange={(e) => setOrigins(e.target.value)} rows={3} placeholder={'https://careers.example.com\nhttps://staging.example.com'} />
          <span className={s.hint}>Sites whose own forms may post applications from the browser. One per line, https only.</span>
        </label>
      </div>
    </Modal>
  );
}
