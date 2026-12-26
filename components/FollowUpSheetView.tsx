'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, CheckCircle2, Clock, ExternalLink, FileText, FolderKanban, Palette, PhoneCall, ThumbsDown, ThumbsUp, UserPlus, Users, XCircle } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import AppShell from './AppShell';
import FollowUpTeamView from './FollowUpTeamView';
import CommonButton from './ui/CommonButton';
import StatTile from './ui/StatTile';
import EmptyState from './ui/EmptyState';
import { SkeletonTable } from './ui/Skeleton';
import { RefreshButton } from './ui/ListControls';
import { useToast } from './ui/ToastProvider';
import { todayDateInputValue } from '@/lib/dateHelpers';
import type { FollowUpSheet, SheetCallback, SheetDeal, SheetLead, SheetQuotation, TeamFollowUpMember } from '@/lib/salesFollowUpSheet';
import styles from './followUpSheet.module.css';

// Sales' everyday Follow-up Sheet (lib/salesFollowUpSheet.ts) — the same
// checklist the morning email lists, with a line per item to write the
// follow-up feedback and the next date. Each save goes through the record's
// own existing endpoint, so it lands exactly where it would from that record's
// page: a deal remark on the project timeline (+ its Next Follow-up Date), a
// quotation follow-up note, or a logged call-back on the lead.

type Kind = 'deal' | 'callback' | 'lead' | 'quotation';
interface RowState {
  feedback: string;
  next: string;
  saving: boolean;
  done: boolean;
}

const rowKey = (kind: Kind, id: string) => `${kind}:${id}`;

function dueLabel(daysOverdue: number): string {
  return daysOverdue <= 0 ? 'Due today' : `${daysOverdue} day${daysOverdue === 1 ? '' : 's'} overdue`;
}

function prettyDate(isoDate: string): string {
  if (!isoDate) return '';
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
}

async function send(url: string, method: 'POST' | 'PATCH', body: unknown): Promise<void> {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || `Could not save (HTTP ${response.status}).`);
  }
}

async function fetchSheet(): Promise<FollowUpSheet | null> {
  try {
    const response = await fetch('/api/follow-ups', { cache: 'no-store' });
    return response.ok ? ((await response.json()) as FollowUpSheet) : null;
  } catch {
    return null;
  }
}

export default function FollowUpSheetView({ currentUserName, canViewTeam = false }: { currentUserName: string; canViewTeam?: boolean }) {
  const toast = useToast();
  const [sheet, setSheet] = useState<FollowUpSheet | null>(null);
  const [failed, setFailed] = useState(false);
  const [rows, setRows] = useState<Record<string, RowState>>({});
  // 'team' is a read-only supervision view: it answers "who still has
  // follow-ups outstanding". The feedback forms stay off it deliberately —
  // a remark saved from here would be attributed to the manager, not to the
  // rep whose record it is, which is not what a follow-up log should say.
  const [tab, setTab] = useState<'mine' | 'team'>('mine');
  const [team, setTeam] = useState<TeamFollowUpMember[] | null>(null);
  const [teamFailed, setTeamFailed] = useState(false);

  const loadTeam = useCallback(() => {
    setTeamFailed(false);
    return fetch('/api/follow-ups?scope=team', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('failed'))))
      .then((json: { members: TeamFollowUpMember[] }) => setTeam(json.members || []))
      .catch(() => setTeamFailed(true));
  }, []);

  useEffect(() => {
    if (tab === 'team' && team === null && !teamFailed) loadTeam();
  }, [tab, team, teamFailed, loadTeam]);

  const applySheet = useCallback((next: FollowUpSheet | null) => {
    if (next) {
      setSheet(next);
      setFailed(false);
    } else {
      setFailed(true);
    }
  }, []);
  const load = useCallback(() => fetchSheet().then(applySheet), [applySheet]);

  useEffect(() => {
    fetchSheet().then(applySheet);
  }, [applySheet]);

  const row = (kind: Kind, id: string): RowState => rows[rowKey(kind, id)] ?? { feedback: '', next: '', saving: false, done: false };
  const patchRow = (kind: Kind, id: string, patch: Partial<RowState>) =>
    setRows((prev) => ({ ...prev, [rowKey(kind, id)]: { ...row(kind, id), ...prev[rowKey(kind, id)], ...patch } }));

  // A closed item (not suitable / not interested / approved / rejected) leaves the sheet right away.
  function dropRow(kind: Kind, id: string) {
    setSheet((prev) => {
      if (!prev) return prev;
      if (kind === 'callback') return { ...prev, callbacks: prev.callbacks.filter((x) => x.id !== id) };
      if (kind === 'lead') return { ...prev, leads: prev.leads.filter((x) => x.id !== id) };
      if (kind === 'quotation') return { ...prev, quotations: prev.quotations.filter((x) => x.id !== id) };
      return prev;
    });
  }

  async function save(kind: Kind, id: string) {
    const state = row(kind, id);
    const feedback = state.feedback.trim();
    if (!feedback) {
      toast.error('Write the follow-up feedback first.');
      return;
    }
    if (kind === 'callback' && !state.next) {
      toast.error('Pick the next call-back date.');
      return;
    }
    patchRow(kind, id, { saving: true });
    try {
      if (kind === 'deal') {
        await send(`/api/projects/${id}`, 'PATCH', { action: 'addRemark', remarks: `Follow-up: ${feedback}` });
        if (state.next) await send(`/api/projects/${id}`, 'PATCH', { nextFollowUpDate: state.next });
      } else if (kind === 'quotation') {
        await send(`/api/quotations/${id}/follow-up`, 'POST', { note: feedback });
      } else {
        await send(`/api/leads/${id}/call`, 'POST', { outcome: 'callback', remark: feedback, callbackAt: state.next });
      }
      patchRow(kind, id, { saving: false, done: true });
      toast.success('Follow-up saved.');
    } catch (error) {
      patchRow(kind, id, { saving: false });
      toast.error(error instanceof Error ? error.message : 'Could not save this follow-up.');
    }
  }

  // Closing outcomes for a call-back, posted to the same
  // /api/leads/[id]/call endpoint save() uses for 'callback' — only the
  // outcome differs. Nothing new server-side: lib/leadCall.ts applies the
  // identical validation, audit trail and capturer notification it applies
  // when the outcome is logged from Lead Capture, so a lead closed here and
  // a lead closed there are the same record. 'suitable' is deliberately NOT
  // offered: it creates a Sales project, which is not a one-click action.
  async function closeLead(id: string, outcome: 'completed' | 'not_suitable', label: string) {
    const state = row('callback', id);
    const remark = state.feedback.trim();
    // Both are enforced by lib/leadCall.ts's validate(); checked here so the
    // person gets the reason inline instead of a rejected request.
    if (!remark) {
      toast.error(`Write what happened on the call before marking it ${label.toLowerCase()}.`);
      return;
    }
    patchRow('callback', id, { saving: true });
    try {
      await send(`/api/leads/${id}/call`, 'POST', { outcome, remark, callbackAt: '' });
      patchRow('callback', id, { saving: false, done: true });
      dropRow('callback', id);
      toast.success(`Lead marked ${label.toLowerCase()}.`);
    } catch (error) {
      patchRow('callback', id, { saving: false });
      toast.error(error instanceof Error ? error.message : 'Could not save this outcome.');
    }
  }

  // Quotation outcome — PATCH /api/quotations/[id]/status, the same
  // owner-gated endpoint My Quotations uses. updateQuotationStatus applies
  // the same supersede rule, status_changed_at stamp and author
  // notification it applies there; this is only another caller of it.
  async function setQuotationStatus(id: string, status: 'approved' | 'rejected', label: string) {
    patchRow('quotation', id, { saving: true });
    try {
      const note = row('quotation', id).feedback.trim();
      // Log the typed feedback first, so the reason is on the record rather
      // than lost when the row disappears from tomorrow's sheet.
      if (note) await send(`/api/quotations/${id}/follow-up`, 'POST', { note });
      await send(`/api/quotations/${id}/status`, 'PATCH', { status });
      patchRow('quotation', id, { saving: false, done: true });
      dropRow('quotation', id);
      toast.success(`Quotation marked ${label.toLowerCase()}.`);
    } catch (error) {
      patchRow('quotation', id, { saving: false });
      toast.error(error instanceof Error ? error.message : 'Could not update this quotation.');
    }
  }

  // Outcome for a lead that has never been called. Same endpoint and same
  // validation as a call-back's outcome — only 'suitable' is offered here as
  // well as the two closing outcomes, because qualifying a brand-new lead IS
  // the point of the call, and lib/leadCall.ts is what creates the Sales
  // project from it. Reuses the row's feedback + date fields, both of which
  // validate() requires on every outcome.
  async function logLeadOutcome(id: string, outcome: 'suitable' | 'completed' | 'not_suitable', label: string) {
    const state = row('lead', id);
    const remark = state.feedback.trim();
    if (!remark) {
      toast.error('Write what happened on the call first.');
      return;
    }
    if (outcome === 'suitable' && !state.next) {
      toast.error('Pick the next follow-up date.');
      return;
    }
    patchRow('lead', id, { saving: true });
    try {
      await send(`/api/leads/${id}/call`, 'POST', { outcome, remark, callbackAt: outcome === 'suitable' ? state.next : '' });
      patchRow('lead', id, { saving: false, done: true });
      if (outcome !== 'suitable') dropRow('lead', id);
      toast.success(outcome === 'suitable' ? 'Lead qualified — a Sales project was created.' : `Lead marked ${label.toLowerCase()}.`);
    } catch (error) {
      patchRow('lead', id, { saving: false });
      toast.error(error instanceof Error ? error.message : 'Could not save this outcome.');
    }
  }

  const total = sheet ? sheet.deals.length + sheet.callbacks.length + sheet.leads.length + sheet.quotations.length + (sheet.designs?.length ?? 0) : 0;
  const doneCount = Object.values(rows).filter((r) => r.done).length;

  // Every row carries the same two affordances, whatever kind it is:
  //   * a status chip saying in words whether this item is still PENDING,
  //     so a manager reading over someone's shoulder does not have to infer
  //     it from an empty textarea; and
  //   * a button that opens the actual record, because writing the feedback
  //     usually means checking the project / quotation / lead first.
  // 'done' is this session's state only — the sheet is rebuilt server-side on
  // reload — so the chip says "Done (saved)" rather than implying the item
  // will still read as done tomorrow.
  function statusAndOpen(kind: Kind, id: string, href: string | null, openLabel: string, extra?: ReactNode) {
    const done = row(kind, id).done;
    return (
      <div className={styles.rowActions}>
        <span className={done ? styles.statusDone : styles.statusPending}>
          {done ? <CheckCircle2 size={12} /> : <Clock size={12} />}
          {done ? 'Done (saved)' : 'Pending follow-up'}
        </span>
        <span className={styles.rowButtons}>
          {!done && extra}
          {href && (
            <CommonButton variant="outlined" size="sm" href={href} trailingIcon={<ArrowRight size={13} />}>
              {openLabel}
            </CommonButton>
          )}
        </span>
      </div>
    );
  }

  function feedbackLine(kind: Kind, id: string, nextLabel: string, nextRequired: boolean) {
    const state = row(kind, id);
    if (state.done) {
      return (
        <div className={styles.doneLine}>
          <CheckCircle2 size={16} /> Done — {state.feedback.trim()}
          {state.next ? ` · next ${prettyDate(state.next)}` : ''}
        </div>
      );
    }
    return (
      <div className={styles.entry}>
        <textarea
          className={styles.feedback}
          rows={2}
          placeholder="Follow-up feedback — what happened, what the client said…"
          value={state.feedback}
          onChange={(e) => patchRow(kind, id, { feedback: e.target.value })}
          aria-label="Follow-up feedback"
        />
        <div className={styles.entryActions}>
          <label className={styles.nextLabel}>
            {nextLabel}
            {nextRequired ? ' *' : ''}
            <input
              type="date"
              className={styles.dateInput}
              min={todayDateInputValue()}
              value={state.next}
              onChange={(e) => patchRow(kind, id, { next: e.target.value })}
            />
          </label>
          <CommonButton variant="primary" size="sm" loading={state.saving} loadingLabel="Saving…" onClick={() => save(kind, id)}>
            Save follow-up
          </CommonButton>
        </div>
      </div>
    );
  }

  const dealItem = (d: SheetDeal) => (
    <li key={d.id} className={`${styles.item} ${row('deal', d.id).done ? styles.itemDone : ''}`}>
      <div className={styles.itemHead}>
        <div>
          <Link href={`/projects/${d.id}`} className={styles.itemTitle}>{d.name} <ExternalLink size={12} /></Link>
          <div className={styles.itemSub}>{[d.client, d.stage].filter(Boolean).join(' · ')}</div>
        </div>
        <span className={d.daysOverdue > 0 ? styles.badgeOverdue : styles.badgeToday}>{dueLabel(d.daysOverdue)}</span>
      </div>
      {statusAndOpen(
        'deal',
        d.id,
        `/projects/${d.id}`,
        'View project',
        // Won/Lost/On-hold each have a gate on the project page (PO +
        // technical person for Won, a written reason for Lost and Hold).
        // This opens that same dialog rather than repeating any of it here.
        <CommonButton variant="outlined" size="sm" href={`/projects/${d.id}?action=close`} leadingIcon={<CheckCircle2 size={13} />}>
          Close deal
        </CommonButton>
      )}
      {feedbackLine('deal', d.id, 'Next follow-up', false)}
    </li>
  );

  const callbackItem = (c: SheetCallback) => (
    <li key={c.id} className={`${styles.item} ${row('callback', c.id).done ? styles.itemDone : ''}`}>
      <div className={styles.itemHead}>
        <div>
          <span className={styles.itemTitle}>{c.name}</span>
          <div className={styles.itemSub}>
            {[c.company, c.phone].filter(Boolean).join(' · ')}
            {c.phone && <> · <a href={`tel:${c.phone}`}>Call</a></>}
          </div>
          {c.lastRemark && <div className={styles.itemSub}>Last call: {c.lastRemark}</div>}
        </div>
        <span className={c.daysOverdue > 0 ? styles.badgeOverdue : styles.badgeToday}>{dueLabel(c.daysOverdue)}</span>
      </div>
      {statusAndOpen(
        'callback',
        c.id,
        '/leads?filter=to-call',
        'View in Leads',
        <>
          <CommonButton variant="outlined" size="sm" disabled={row('callback', c.id).saving} leadingIcon={<XCircle size={13} />} onClick={() => closeLead(c.id, 'completed', 'Not interested')}>
            Not interested
          </CommonButton>
          <CommonButton variant="outlined" size="sm" disabled={row('callback', c.id).saving} leadingIcon={<ThumbsDown size={13} />} onClick={() => closeLead(c.id, 'not_suitable', 'Not suitable')}>
            Not suitable
          </CommonButton>
        </>
      )}
      {feedbackLine('callback', c.id, 'Next call-back', true)}
      {!row('callback', c.id).done && (
        <div className={styles.hint}>
          Lead turned suitable or not interested? Log that outcome on <Link href="/leads">Lead Capture</Link> instead.
        </div>
      )}
    </li>
  );

  const quotationItem = (q: SheetQuotation) => (
    <li key={q.id} className={`${styles.item} ${row('quotation', q.id).done ? styles.itemDone : ''}`}>
      <div className={styles.itemHead}>
        <div>
          <span className={styles.itemTitle}>{q.number}</span>
          <div className={styles.itemSub}>
            {[q.client, `Rs. ${q.total.toLocaleString('en-IN')}`].filter(Boolean).join(' · ')}
          </div>
        </div>
        <span className={styles.badgeOverdue}>{q.daysSince} days since {q.lastFollowUp ? 'last follow-up' : 'sent'}</span>
      </div>
      {statusAndOpen(
        'quotation',
        q.id,
        `/my-quotations?highlight=${encodeURIComponent(q.id)}`,
        'View quotation',
        <>
          <CommonButton variant="outlined" size="sm" disabled={row('quotation', q.id).saving} leadingIcon={<ThumbsUp size={13} />} onClick={() => setQuotationStatus(q.id, 'approved', 'Approved')}>
            Approved
          </CommonButton>
          <CommonButton variant="outlined" size="sm" disabled={row('quotation', q.id).saving} leadingIcon={<XCircle size={13} />} onClick={() => setQuotationStatus(q.id, 'rejected', 'Rejected')}>
            Rejected
          </CommonButton>
        </>
      )}
      {feedbackLine('quotation', q.id, 'Next follow-up', false)}
    </li>
  );

  const leadItem = (l: SheetLead) => (
    <li key={l.id} className={`${styles.item} ${row('lead', l.id).done ? styles.itemDone : ''}`}>
      <div className={styles.itemHead}>
        <div>
          <span className={styles.itemTitle}>{l.name}</span>
          <div className={styles.itemSub}>
            {[l.company, l.phone, l.source].filter(Boolean).join(' · ')}
            {l.phone && <> · <a href={`tel:${l.phone}`}>Call</a></>}
          </div>
        </div>
        <span className={l.daysWaiting > 0 ? styles.badgeToday : styles.badgeNew}>
          {l.daysWaiting === 0 ? 'Assigned today' : `${l.daysWaiting} day${l.daysWaiting === 1 ? '' : 's'} waiting`}
        </span>
      </div>
      {statusAndOpen(
        'lead',
        l.id,
        '/leads?filter=assigned-to-me',
        'View in Leads',
        <>
          <CommonButton variant="outlined" size="sm" disabled={row('lead', l.id).saving} leadingIcon={<ThumbsUp size={13} />} onClick={() => logLeadOutcome(l.id, 'suitable', 'Suitable')}>
            Suitable
          </CommonButton>
          <CommonButton variant="outlined" size="sm" disabled={row('lead', l.id).saving} leadingIcon={<ThumbsDown size={13} />} onClick={() => logLeadOutcome(l.id, 'not_suitable', 'Not suitable')}>
            Not suitable
          </CommonButton>
          <CommonButton variant="outlined" size="sm" disabled={row('lead', l.id).saving} leadingIcon={<XCircle size={13} />} onClick={() => logLeadOutcome(l.id, 'completed', 'Not interested')}>
            Not interested
          </CommonButton>
        </>
      )}
      {feedbackLine('lead', l.id, 'Next follow-up', true)}
      {!row('lead', l.id).done && (
        <div className={styles.hint}>
          &ldquo;Suitable&rdquo; qualifies this lead and creates a Sales project &mdash; the same as recording the outcome on Lead Capture.
        </div>
      )}
    </li>
  );

  return (
    <AppShell title="Follow-up Sheet" subtitle={sheet ? `${currentUserName} · ${prettyDate(sheet.date)}` : 'Your follow-ups for today'}>
      <div className={styles.page}>
        <div className={styles.toolbar}>
          <p className={styles.intro}>
            {tab === 'mine'
              ? 'Follow up on each item below and write what happened. Your sheet is also emailed every morning.'
              : 'Everyone you oversee who still has follow-ups outstanding, heaviest first. Read-only — each person writes their own feedback on their own sheet.'}
          </p>
          <div className={styles.toolbarRight}>
            {canViewTeam && (
              <div className={styles.tabs} role="tablist" aria-label="Whose follow-ups">
                <button type="button" role="tab" aria-selected={tab === 'mine'} className={tab === 'mine' ? styles.tabOn : styles.tab} onClick={() => setTab('mine')}>
                  My sheet
                </button>
                <button type="button" role="tab" aria-selected={tab === 'team'} className={tab === 'team' ? styles.tabOn : styles.tab} onClick={() => setTab('team')}>
                  <Users size={13} /> Team
                </button>
              </div>
            )}
            <RefreshButton onRefresh={() => { if (tab === 'team') { setTeam(null); loadTeam(); } else { load(); } }} />
          </div>
        </div>

        {tab === 'team' ? (
          teamFailed ? (
            <EmptyState title="Could not load the team view" message="Check your connection and press Refresh." />
          ) : team === null ? (
            <SkeletonTable rows={4} columns={3} />
          ) : team.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="Nobody has follow-ups outstanding" message="Every person you oversee is clear for today." />
          ) : (
            <FollowUpTeamView team={team} />
          )
        ) : failed && !sheet ? (
          <EmptyState title="Could not load your follow-ups" message="Check your connection and press Refresh." />
        ) : !sheet ? (
          <SkeletonTable rows={4} columns={3} />
        ) : total === 0 ? (
          <EmptyState icon={CheckCircle2} title="No follow-ups due today" message="Nothing is due — leads, deals, call-backs and quotations show up here on the day they need a follow-up." />
        ) : (
          <>
            <div className={styles.stats}>
              <StatTile label="Due today" value={total} />
              <StatTile label="Done" value={doneCount} tone="success" />
              <StatTile label="Remaining" value={Math.max(0, total - doneCount)} tone={total - doneCount > 0 ? 'warning' : 'default'} />
            </div>

            {sheet.deals.length > 0 && (
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}><FolderKanban size={16} /> Deals to follow up <span>({sheet.deals.length})</span></h2>
                <ul className={styles.list}>{sheet.deals.map(dealItem)}</ul>
              </section>
            )}
            {sheet.callbacks.length > 0 && (
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}><PhoneCall size={16} /> Call-backs due <span>({sheet.callbacks.length})</span></h2>
                <ul className={styles.list}>{sheet.callbacks.map(callbackItem)}</ul>
              </section>
            )}
            {sheet.leads.length > 0 && (
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}><UserPlus size={16} /> New leads to call <span>({sheet.leads.length})</span></h2>
                <ul className={styles.list}>{sheet.leads.map(leadItem)}</ul>
              </section>
            )}
            {sheet.quotations.length > 0 && (
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}><FileText size={16} /> Quotations awaiting a follow-up <span>({sheet.quotations.length})</span></h2>
                <ul className={styles.list}>{sheet.quotations.map(quotationItem)}</ul>
              </section>
            )}
            {!!sheet.designs?.length && (
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}><Palette size={16} /> Interior designs needing action <span>({sheet.designs.length})</span></h2>
                <ul className={styles.list}>
                  {sheet.designs.map((d) => (
                    <li key={d.id} className={styles.item}>
                      <div className={styles.itemHead}>
                        <div>
                          <Link href={`/interior/designs/${d.id}`} className={styles.itemTitle}>{d.name} <ExternalLink size={12} /></Link>
                          <div className={styles.itemSub}>{d.client}</div>
                          {d.note && <div className={styles.itemSub}>Client: {d.note}</div>}
                        </div>
                        <span className={styles.badgeOverdue}>{d.status === 'changes_requested' ? 'Client asked for changes' : `Shared ${d.daysSince} days ago, no reply`}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
