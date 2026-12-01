'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  SUPPORT_STATUS_LABEL,
  SupportActor,
  SupportTicketStatus,
  allowedTransitions,
  transitionRequiresReason
} from '@/lib/supportTicketWorkflow';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import PageBackButton from './ui/PageBackButton';
import { SkeletonDetail } from './ui/Skeleton';
import historyStyles from './quotationHistory.module.css';
import calcStyles from './calculator.module.css';
import rd from './tmsRecordDetail.module.css';
import sd from './supportTicketDetail.module.css';
import { ArrowRight, CheckCircle2, Eye, Lock, RotateCcw, Send, Timer, XCircle } from 'lucide-react';

function initialsOf(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
import Select from '@/components/ui/Select';

interface Comment {
  id: string;
  body: string;
  is_internal: boolean;
  author_name: string;
  created_at: string;
}

interface Ticket {
  id: string;
  ticket_number: string;
  title: string;
  description: string;
  category: string;
  issue_type: string;
  product: string;
  model_serial: string;
  customer_name: string;
  location: string;
  priority: string;
  status: SupportTicketStatus;
  partner_name: string;
  assignee_name: string;
  assignee_id: string;
  created_by_name: string;
  created_at: string;
  occurred_on: string;
  resolution_summary: string;
  root_cause: string;
  corrective_action: string;
  reopened_count: number;
  sla: { breached: boolean; responseState: string; resolutionState: string; minutesRemaining: number | null } | null;
}

interface Payload {
  ticket: Ticket;
  comments: Comment[];
  history: { from_status: string | null; to_status: string; at: string }[];
  actor: SupportActor | null;
}

export default function SupportTicketDetailView({ ticketId }: { ticketId: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [engineers, setEngineers] = useState<{ id: string; name: string }[]>([]);
  const [status, setStatus] = useState('Loading...');
  const [error, setError] = useState('');
  const [comment, setComment] = useState('');
  const [commentInternal, setCommentInternal] = useState(true);
  const [pendingStatus, setPendingStatus] = useState<SupportTicketStatus | ''>('');
  const [reason, setReason] = useState('');
  const [resolution, setResolution] = useState({ summary: '', rootCause: '', correctiveAction: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/support/tickets/${ticketId}`);
      if (!response.ok) {
        setStatus(response.status === 403 ? 'You do not have access to this ticket.' : 'Ticket not found.');
        return;
      }
      setData(await response.json());
      setStatus('');
    } catch {
      setStatus('Could not reach the server.');
    }
  }, [ticketId]);

  useEffect(() => {
    load();
    fetch('/api/support/tickets?queue=open')
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => setEngineers(body?.engineers ?? []))
      .catch(() => undefined);
  }, [load]);

  async function patch(payload: Record<string, unknown>) {
    setError('');
    setBusy(true);
    try {
      const response = await fetch(`/api/support/tickets/${ticketId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!response.ok) {
        const b = await response.json().catch(() => null);
        setError(b?.error || 'Could not update the ticket.');
        return false;
      }
      await load();
      return true;
    } catch {
      setError('Could not reach the server.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submitComment(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const response = await fetch(`/api/support/tickets/${ticketId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: comment, isInternal: commentInternal })
      });
      if (!response.ok) {
        const b = await response.json().catch(() => null);
        setError(b?.error || 'Could not post the comment.');
        return;
      }
      setComment('');
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function applyStatus() {
    if (!pendingStatus) return;
    const ok = await patch({
      status: pendingStatus,
      reason,
      resolutionSummary: resolution.summary,
      rootCause: resolution.rootCause,
      correctiveAction: resolution.correctiveAction
    });
    if (ok) {
      setPendingStatus('');
      setReason('');
      setResolution({ summary: '', rootCause: '', correctiveAction: '' });
    }
  }

  if (!data) {
    return (
      <AppShell title="Support ticket" subtitle="Operations › technical support">
        <div className={rd.topBar}>
          <PageBackButton fallbackRoute="/support" />
        </div>
        {status === 'Loading...' ? <SkeletonDetail panels={2} pairs={6} withTopRow={false} /> : <div className={historyStyles.status}>{status}</div>}
      </AppShell>
    );
  }

  const { ticket, comments, history, actor } = data;
  const canAct = actor === 'manager' || actor === 'engineer';
  const options = actor ? allowedTransitions(ticket.status, actor) : [];
  const fmt = (iso: string) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const slaTone = ticket.sla?.breached ? 'bad' : ticket.sla && (ticket.sla.responseState === 'due_soon' || ticket.sla.resolutionState === 'due_soon') ? 'warn' : 'ok';
  const slaText = !ticket.sla
    ? ''
    : ticket.sla.breached
      ? 'SLA breached'
      : ticket.sla.minutesRemaining !== null
        ? `SLA · ${ticket.sla.minutesRemaining >= 60 ? `${Math.floor(ticket.sla.minutesRemaining / 60)}h ${ticket.sla.minutesRemaining % 60}m` : `${ticket.sla.minutesRemaining}m`} left`
        : 'SLA on track';

  return (
    <AppShell title={`${ticket.ticket_number} — ${ticket.title}`} subtitle="Operations › technical support">
      <div className={rd.topBar}>
        <PageBackButton fallbackRoute="/support" />
        <span className={`${sd.pill} ${sd.pillStatus}`}>{SUPPORT_STATUS_LABEL[ticket.status] ?? ticket.status}</span>
        <span className={`${sd.pill} ${sd[`pr_${ticket.priority}`] || ''}`}>{ticket.priority} priority</span>
        {ticket.sla && <span className={`${sd.pill} ${sd[`sla_${slaTone}`]}`}><Timer size={13} aria-hidden="true" /> {slaText}</span>}
        {ticket.reopened_count > 0 && <span className={`${sd.pill} ${sd.pr_medium}`}><RotateCcw size={13} aria-hidden="true" /> Reopened {ticket.reopened_count}×</span>}
      </div>

      {error && (
        <div className={`${rd.banner} ${rd.bannerDanger}`} role="alert">
          <XCircle size={18} aria-hidden="true" />
          <div className={rd.bannerText}><strong>{error}</strong></div>
        </div>
      )}

      {/* ---- Summary ---- */}
      <section className={rd.summary}>
        <div className={rd.summaryHead}>
          <span className={rd.code}>{ticket.ticket_number}</span>
          <h2 className={rd.summaryTitle}>{ticket.title}</h2>
        </div>
        <dl className={rd.facts}>
          <div className={rd.fact}><dt>Raised by</dt><dd>{ticket.partner_name || `${ticket.created_by_name} (internal)`}</dd></div>
          <div className={rd.fact}><dt>Raised on</dt><dd>{fmt(ticket.created_at)}</dd></div>
          <div className={rd.fact}><dt>Assigned to</dt><dd>{ticket.assignee_name || <span className={sd.unassigned}>Unassigned</span>}</dd></div>
          <div className={rd.fact}><dt>Customer</dt><dd>{ticket.customer_name || '—'}</dd></div>
          <div className={rd.fact}><dt>Product</dt><dd>{ticket.product || '—'}</dd></div>
          <div className={rd.fact}><dt>Model / serial</dt><dd>{ticket.model_serial || '—'}</dd></div>
          <div className={rd.fact}><dt>Issue type</dt><dd>{ticket.issue_type || '—'}</dd></div>
          <div className={rd.fact}><dt>Location</dt><dd>{ticket.location || '—'}</dd></div>
          <div className={rd.fact}><dt>Occurred</dt><dd>{ticket.occurred_on || '—'}</dd></div>
        </dl>
      </section>

      <div className={rd.layout}>
        {/* ================= Main ================= */}
        <div className={rd.main}>
          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>Issue</h3>
            <p className={ticket.description ? rd.text : rd.muted}>{ticket.description || 'No description provided.'}</p>
          </section>

          {ticket.resolution_summary && (
            <section className={`${rd.panel} ${sd.resolution}`}>
              <h3 className={rd.panelTitle}><CheckCircle2 size={16} aria-hidden="true" /> Resolution</h3>
              <p className={rd.text}>{ticket.resolution_summary}</p>
              {(ticket.root_cause || ticket.corrective_action) && (
                <div className={rd.textBlocks}>
                  {ticket.root_cause && (
                    <div className={rd.textBlock}><span className={rd.textLabel}>Root cause</span><p className={rd.text}>{ticket.root_cause}</p></div>
                  )}
                  {ticket.corrective_action && (
                    <div className={rd.textBlock}><span className={rd.textLabel}>Corrective action</span><p className={rd.text}>{ticket.corrective_action}</p></div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* ---- Conversation ---- */}
          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>Conversation <span className={rd.count}>{comments.length}</span></h3>
            {comments.length === 0 ? (
              <p className={rd.muted}>No messages yet.</p>
            ) : (
              <ul className={sd.thread}>
                {comments.map((c) => (
                  <li key={c.id} className={`${sd.msg} ${c.is_internal ? sd.msgInternal : sd.msgPublic}`}>
                    <span className={sd.msgAvatar} aria-hidden="true">{initialsOf(c.author_name)}</span>
                    <div className={sd.msgBody}>
                      <div className={sd.msgHead}>
                        <strong>{c.author_name}</strong>
                        <span className={sd.msgTime}>{fmt(c.created_at)}</span>
                        {/* Shown on every message, not implied by placement — an
                            engineer must see at a glance what the partner can read. */}
                        <span className={c.is_internal ? sd.tagInternal : sd.tagPublic}>
                          {c.is_internal ? <><Lock size={11} aria-hidden="true" /> Internal note</> : <><Eye size={11} aria-hidden="true" /> Visible to partner</>}
                        </span>
                      </div>
                      <p className={rd.text}>{c.body}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {canAct && (
              <form onSubmit={submitComment} className={`${sd.composer} ${commentInternal ? sd.composerInternal : ''}`}>
                <textarea
                  className={sd.composerInput}
                  rows={3}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder={commentInternal ? 'Write an internal note — only your team sees this…' : 'Reply to the partner…'}
                  required
                />
                <div className={sd.composerFoot}>
                  <label className={sd.switch}>
                    <input type="checkbox" role="switch" checked={commentInternal} onChange={(e) => setCommentInternal(e.target.checked)} />
                    <span className={sd.switchTrack} aria-hidden="true"><span className={sd.switchThumb} /></span>
                    Internal note — not visible to the partner
                  </label>
                  <span className={rd.grow} />
                  <CommonButton type="submit" variant="primary" leadingIcon={<Send />} disabled={busy || !comment.trim()}>
                    {commentInternal ? 'Add note' : 'Send reply'}
                  </CommonButton>
                </div>
              </form>
            )}
          </section>
        </div>

        {/* ================= Side ================= */}
        <aside className={rd.side}>
          {canAct && (
            <section className={`${rd.panel} ${rd.panelAction}`}>
              <h3 className={rd.panelTitle}>Actions</h3>
              {actor === 'manager' && (
                <>
                  <label className={sd.field}>
                    <span className={rd.textLabel}>Assign to</span>
                    <Select value={ticket.assignee_id} onChange={(e) => patch({ assigneeId: e.target.value })}>
                      <option value="">Unassigned</option>
                      {engineers.map((u) => (
                        <option key={u.id} value={u.id}>{u.name}</option>
                      ))}
                    </Select>
                  </label>
                  <label className={sd.field}>
                    <span className={rd.textLabel}>Priority</span>
                    <Select value={ticket.priority} onChange={(e) => patch({ priority: e.target.value })}>
                      {['low', 'medium', 'high', 'critical'].map((p) => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </Select>
                    <span className={rd.hint}>Changing priority restamps the SLA targets from the ticket&apos;s creation time.</span>
                  </label>
                </>
              )}
              <label className={sd.field}>
                <span className={rd.textLabel}>Move to</span>
                <Select value={pendingStatus} onChange={(e) => setPendingStatus(e.target.value as SupportTicketStatus)}>
                  <option value="">Choose…</option>
                  {/* Only transitions this actor may make — the server re-checks
                      the same table, so this is convenience, not the gate. */}
                  {options.map((s) => (
                    <option key={s} value={s}>{SUPPORT_STATUS_LABEL[s]}</option>
                  ))}
                </Select>
              </label>

              {pendingStatus && (
                <div className={sd.moveBox}>
                  {pendingStatus === 'resolved' && (
                    <>
                      <label className={sd.field}>
                        <span className={rd.textLabel}>Resolution summary</span>
                        <textarea className={calcStyles.formControl} rows={2} value={resolution.summary} onChange={(e) => setResolution({ ...resolution, summary: e.target.value })} />
                      </label>
                      <label className={sd.field}>
                        <span className={rd.textLabel}>Root cause</span>
                        <textarea className={calcStyles.formControl} rows={2} value={resolution.rootCause} onChange={(e) => setResolution({ ...resolution, rootCause: e.target.value })} />
                      </label>
                      <label className={sd.field}>
                        <span className={rd.textLabel}>Corrective action</span>
                        <textarea className={calcStyles.formControl} rows={2} value={resolution.correctiveAction} onChange={(e) => setResolution({ ...resolution, correctiveAction: e.target.value })} />
                      </label>
                    </>
                  )}
                  {transitionRequiresReason(pendingStatus) && (
                    <label className={sd.field}>
                      <span className={rd.textLabel}>Reason *</span>
                      <textarea className={calcStyles.formControl} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
                    </label>
                  )}
                  <div className={sd.moveButtons}>
                    <CommonButton variant="secondary" onClick={() => setPendingStatus('')}>Cancel</CommonButton>
                    <CommonButton variant="primary" disabled={busy} onClick={applyStatus}>Move to {SUPPORT_STATUS_LABEL[pendingStatus]}</CommonButton>
                  </div>
                </div>
              )}
            </section>
          )}

          <section className={rd.panel}>
            <h3 className={rd.panelTitle}>Status history <span className={rd.count}>{history.length}</span></h3>
            {history.length === 0 ? (
              <p className={rd.muted}>No status changes yet.</p>
            ) : (
              <ol className={sd.timeline}>
                {history.map((h, i) => (
                  <li key={i} className={sd.tlItem}>
                    <span className={sd.tlDot} aria-hidden="true" />
                    <div className={sd.tlBody}>
                      <span className={sd.tlChange}>
                        {h.from_status ? <span className={sd.tlFrom}>{SUPPORT_STATUS_LABEL[h.from_status as SupportTicketStatus] ?? h.from_status}</span> : null}
                        {h.from_status ? <ArrowRight size={12} aria-hidden="true" /> : null}
                        <strong>{SUPPORT_STATUS_LABEL[h.to_status as SupportTicketStatus] ?? h.to_status}</strong>
                      </span>
                      <span className={sd.tlTime}>{fmt(h.at)}</span>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </aside>
      </div>
    </AppShell>
  );
}
