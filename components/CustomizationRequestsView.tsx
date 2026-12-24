'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import CommonButton from '@/components/ui/CommonButton';
import Select from '@/components/ui/Select';
import { useToast } from '@/components/ui/ToastProvider';
import calcStyles from '@/components/calculator.module.css';
import {
  CUSTOMIZATION_CATEGORIES,
  CUSTOMIZATION_PRIORITIES,
  CUSTOMIZATION_STATUS_LABEL,
  type ClientCustomizationView,
  type CustomizationStatus
} from '@/lib/platform/customizationRules';
import s from './customizationRequests.module.css';

// The organization's side of customization requests: what they asked NANTA
// TECH for, the proposal (one-time fee, any agreed monthly fee, milestones),
// their decisions, and the shared conversation. Internal NANTA notes, costs
// and team never reach this page (lib/platform/customizationRules clientView).

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function statusClass(status: CustomizationStatus): string {
  if (status === 'PROPOSAL_SENT' || status === 'CLIENT_APPROVAL') return `${s.status} ${s.statusAction}`;
  if (status === 'DEPLOYED' || status === 'COMPLETED') return `${s.status} ${s.statusDone}`;
  if (status === 'REJECTED' || status === 'CANCELLED') return `${s.status} ${s.statusClosed}`;
  return s.status;
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return response.json().catch(() => ({}));
}

export default function CustomizationRequestsView() {
  const toast = useToast();
  const [list, setList] = useState<ClientCustomizationView[] | null>(null);
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  // Keyed by id, so switching requests never shows the previous one's detail.
  const [loaded, setLoaded] = useState<{ id: string; view: ClientCustomizationView | null } | null>(null);
  const [loadError, setLoadError] = useState('');
  const detail = loaded && loaded.id === selected ? loaded.view : null;

  const fetchList = useCallback(async () => {
    const response = await fetch('/api/admin/customizations', { cache: 'no-store' });
    const data = await readJson(response);
    return response.ok ? { requests: (data.requests as ClientCustomizationView[]) ?? [], error: '' } : { requests: null, error: String(data.error || 'Could not load requests.') };
  }, []);

  const fetchDetail = useCallback(async (id: string) => {
    const response = await fetch(`/api/admin/customizations/${id}`, { cache: 'no-store' });
    const data = await readJson(response);
    return response.ok ? (data.request as ClientCustomizationView) : null;
  }, []);

  const applyList = useCallback((result: { requests: ClientCustomizationView[] | null; error: string }) => {
    if (!result.requests) return setLoadError(result.error);
    const requests = result.requests;
    setList(requests);
    setSelected((current) => current ?? (requests[0]?.id || 'new'));
  }, []);

  useEffect(() => {
    let live = true;
    fetchList().then((result) => { if (live) applyList(result); });
    return () => { live = false; };
  }, [fetchList, applyList]);

  useEffect(() => {
    if (!selected || selected === 'new') return;
    let live = true;
    fetchDetail(selected).then((view) => { if (live) setLoaded({ id: selected, view }); });
    return () => { live = false; };
  }, [selected, fetchDetail]);

  const loadList = async () => applyList(await fetchList());
  const loadDetail = async (id: string) => setLoaded({ id, view: await fetchDetail(id) });

  if (loadError) return <div className={calcStyles.sectionPanel}><p className={s.error}>{loadError}</p></div>;
  if (!list) return <div className={calcStyles.sectionPanel}>Loading…</div>;

  return (
    <div className={s.layout}>
      <div className={s.list}>
        <CommonButton variant="primary" onClick={() => setSelected('new')}>+ New request</CommonButton>
        {list.length === 0 && <p className={s.meta}>No requests yet.</p>}
        {list.map((r) => (
          <button key={r.id} type="button" className={`${s.item} ${selected === r.id ? s.itemActive : ''}`} onClick={() => setSelected(r.id)}>
            <strong>{r.title}</strong>
            <span className={s.meta}>
              <span className={statusClass(r.status)}>{CUSTOMIZATION_STATUS_LABEL[r.status]}</span>
              <span>{r.number}</span>
              <span>{r.updatedAt.slice(0, 10)}</span>
            </span>
          </button>
        ))}
      </div>
      <div className={s.panel}>
        {selected === 'new' && (
          <NewRequestForm
            onCreated={async (id) => {
              toast.success('Request sent to NANTA TECH.');
              await loadList();
              setSelected(id);
            }}
          />
        )}
        {selected && selected !== 'new' && !detail && <div className={calcStyles.sectionPanel}>{loaded?.id === selected ? 'This request could not be opened.' : 'Loading…'}</div>}
        {detail && (
          <RequestDetail
            r={detail}
            onChanged={async (message) => {
              if (message) toast.success(message);
              await Promise.all([loadList(), loadDetail(detail.id)]);
            }}
          />
        )}
      </div>
    </div>
  );
}

function NewRequestForm({ onCreated }: { onCreated: (id: string) => void }) {
  const [form, setForm] = useState({ title: '', category: 'Module', priority: 'normal', scope: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const response = await fetch('/api/admin/customizations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    const data = await readJson(response);
    setBusy(false);
    if (!response.ok) return setError(String(data.error || 'Could not send the request.'));
    onCreated((data.request as ClientCustomizationView).id);
  }
  return (
    <form className={calcStyles.sectionPanel} onSubmit={submit} noValidate>
      <h2 className={calcStyles.h2}>New customization request</h2>
      <p className={s.meta}>Describe what you need. NANTA TECH reviews it and sends you a proposal with a one-time development fee; nothing is charged until you approve it.</p>
      <div className={s.fieldGrid}>
        <label>
          <span className={s.label}>Title</span>
          <input className={calcStyles.formControl} value={form.title} onChange={set('title')} maxLength={160} placeholder="e.g. Asset management for our field team" />
        </label>
        <label>
          <span className={s.label}>Type</span>
          <Select value={form.category} onChange={set('category')}>{CUSTOMIZATION_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</Select>
        </label>
        <label>
          <span className={s.label}>Priority</span>
          <Select value={form.priority} onChange={set('priority')}>{CUSTOMIZATION_PRIORITIES.map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}</Select>
        </label>
      </div>
      <label style={{ display: 'block', marginTop: 12 }}>
        <span className={s.label}>What do you need?</span>
        <textarea className={calcStyles.formControl} rows={8} value={form.scope} onChange={set('scope')} placeholder="Who will use it, what they need to record or see, approvals, reports…" />
      </label>
      <p className={s.meta}>You can attach requirement documents once the request is created.</p>
      {error && <p className={s.error}>{error}</p>}
      <div className={s.row}><CommonButton type="submit" variant="primary" disabled={busy}>{busy ? 'Sending…' : 'Send request'}</CommonButton></div>
    </form>
  );
}

function RequestDetail({ r, onChanged }: { r: ClientCustomizationView; onChanged: (message?: string) => Promise<void> }) {
  const [comment, setComment] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const [decisionNote, setDecisionNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const closed = r.status === 'COMPLETED' || r.status === 'CANCELLED';
  const isProposal = r.status === 'PROPOSAL_SENT';

  async function decide(decision: 'approve' | 'reject') {
    setBusy(true);
    setError('');
    const response = await fetch(`/api/admin/customizations/${r.id}/decision`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision, comment: decisionNote }) });
    const data = await readJson(response);
    setBusy(false);
    if (!response.ok) return setError(String(data.error || 'Could not save your decision.'));
    setDecisionNote('');
    await onChanged(decision === 'approve' ? (isProposal ? 'Proposal approved.' : 'Delivery accepted.') : 'Sent to NANTA TECH.');
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData();
    form.set('body', comment);
    if (file) form.set('file', file);
    const response = await fetch(`/api/admin/customizations/${r.id}/comments`, { method: 'POST', body: form });
    const data = await readJson(response);
    setBusy(false);
    if (!response.ok) return setError(String(data.error || 'Could not send.'));
    setComment('');
    setFile(null);
    setInputKey((k) => k + 1);
    await onChanged();
  }

  return (
    <>
      <section className={calcStyles.sectionPanel}>
        <div className={s.row} style={{ justifyContent: 'space-between' }}>
          <h2 className={calcStyles.h2} style={{ margin: 0 }}>{r.title}</h2>
          <span className={statusClass(r.status)}>{CUSTOMIZATION_STATUS_LABEL[r.status]}</span>
        </div>
        <p className={s.meta}>{r.number} · {r.category || 'Request'} · priority {r.priority} · requested by {r.requestedBy || '—'} on {r.createdAt.slice(0, 10)}{r.eta && r.pricing ? ` · estimated delivery ${r.eta}` : ''}</p>
        {r.scope && <><span className={s.label}>What was asked</span><div className={s.pre}>{r.scope}</div></>}
        {r.spec && <><span className={s.label} style={{ marginTop: 12 }}>Specification</span><div className={s.pre}>{r.spec}</div></>}
      </section>

      {r.pricing && (
        <section className={calcStyles.sectionPanel}>
          <h3 className={calcStyles.h2}>Proposal</h3>
          <div className={s.money}>
            <span>One-time development fee</span><span>{inr(r.pricing.oneTimeFee ?? 0)}</span>
            {r.pricing.discount > 0 && <><span>Discount</span><span>− {inr(r.pricing.discount)}</span></>}
            <span>GST</span><span>{r.pricing.gstRate}%</span>
            <span className={s.moneyTotal}>Payable once (before GST)</span><span className={s.moneyTotal}>{inr(r.pricing.net)}</span>
            <span>Monthly charge for this module</span><span>{r.pricing.recurringFee > 0 ? `${inr(r.pricing.recurringFee)} / month` : 'None — included in your subscription'}</span>
            {r.pricing.maintenanceFee > 0 && <><span>Maintenance</span><span>{inr(r.pricing.maintenanceFee)} / month</span></>}
          </div>
          {r.milestones.length > 0 && (
            <>
              <span className={s.label} style={{ marginTop: 12 }}>Payment milestones</span>
              {r.milestones.map((m, i) => <div key={i} className={s.meta}>{m.title} · {inr(m.amount)}{m.dueDate ? ` · due ${m.dueDate}` : ''}{m.invoiced ? ' · invoiced' : ''}</div>)}
            </>
          )}
        </section>
      )}

      {r.decision && (
        <section className={s.decision}>
          <strong>{isProposal ? 'NANTA TECH has sent you a proposal.' : 'The work is ready for your acceptance.'}</strong>
          <span className={s.meta}>{isProposal ? 'Approve it to start development. The one-time fee is invoiced after approval.' : 'Accept it if it works as agreed, or tell us what needs to change.'}</span>
          <textarea className={calcStyles.formControl} rows={2} value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} placeholder={isProposal ? 'Comment (required if you decline)' : 'What needs to change (required if you ask for changes)'} />
          <div className={s.row}>
            <CommonButton variant="success" disabled={busy} onClick={() => decide('approve')}>{isProposal ? 'Approve proposal' : 'Accept delivery'}</CommonButton>
            <CommonButton variant="outlined" disabled={busy || !decisionNote.trim()} onClick={() => decide('reject')}>{isProposal ? 'Decline' : 'Request changes'}</CommonButton>
          </div>
        </section>
      )}

      <section className={calcStyles.sectionPanel}>
        <h3 className={calcStyles.h2}>Conversation</h3>
        <div className={s.timeline}>
          {r.events.map((e) => (
            <div key={e.id} className={s.event}>
              <div className={s.meta}>
                <strong>{e.actor}</strong>
                <span>{new Date(e.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                {e.toStatus && <span>{CUSTOMIZATION_STATUS_LABEL[e.toStatus]}</span>}
              </div>
              {e.body && <div className={s.eventBody}>{e.body}</div>}
              {e.attachment && <a href={`/api/admin/customizations/${r.id}/attachments/${e.id}`} target="_blank" rel="noreferrer">📎 {e.attachment.name}</a>}
            </div>
          ))}
        </div>
        {!closed && (
          <form onSubmit={send} style={{ marginTop: 12 }}>
            <textarea className={calcStyles.formControl} rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Write to NANTA TECH…" />
            <div className={s.row} style={{ marginTop: 8 }}>
              <input key={inputKey} type="file" aria-label="Attach a document" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <CommonButton type="submit" variant="primary" disabled={busy || (!comment.trim() && !file)}>Send</CommonButton>
            </div>
          </form>
        )}
        {error && <p className={s.error}>{error}</p>}
      </section>
    </>
  );
}
