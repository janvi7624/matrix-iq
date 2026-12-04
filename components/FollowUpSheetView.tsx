'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, FileText, FolderKanban, PhoneCall } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import StatTile from './ui/StatTile';
import EmptyState from './ui/EmptyState';
import { SkeletonTable } from './ui/Skeleton';
import { RefreshButton } from './ui/ListControls';
import { useToast } from './ui/ToastProvider';
import { todayDateInputValue } from '@/lib/dateHelpers';
import type { FollowUpSheet, SheetCallback, SheetDeal, SheetQuotation } from '@/lib/salesFollowUpSheet';
import styles from './followUpSheet.module.css';

// Sales' everyday Follow-up Sheet (lib/salesFollowUpSheet.ts) — the same
// checklist the morning email lists, with a line per item to write the
// follow-up feedback and the next date. Each save goes through the record's
// own existing endpoint, so it lands exactly where it would from that record's
// page: a deal remark on the project timeline (+ its Next Follow-up Date), a
// quotation follow-up note, or a logged call-back on the lead.

type Kind = 'deal' | 'callback' | 'quotation';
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

export default function FollowUpSheetView({ currentUserName }: { currentUserName: string }) {
  const toast = useToast();
  const [sheet, setSheet] = useState<FollowUpSheet | null>(null);
  const [failed, setFailed] = useState(false);
  const [rows, setRows] = useState<Record<string, RowState>>({});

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

  const total = sheet ? sheet.deals.length + sheet.callbacks.length + sheet.quotations.length : 0;
  const doneCount = Object.values(rows).filter((r) => r.done).length;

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
      {feedbackLine('quotation', q.id, 'Next follow-up', false)}
    </li>
  );

  return (
    <AppShell title="Follow-up Sheet" subtitle={sheet ? `${currentUserName} · ${prettyDate(sheet.date)}` : 'Your follow-ups for today'}>
      <div className={styles.page}>
        <div className={styles.toolbar}>
          <p className={styles.intro}>Follow up on each item below and write what happened. Your sheet is also emailed every morning.</p>
          <RefreshButton onRefresh={() => { load(); }} />
        </div>

        {failed && !sheet ? (
          <EmptyState title="Could not load your follow-ups" message="Check your connection and press Refresh." />
        ) : !sheet ? (
          <SkeletonTable rows={4} columns={3} />
        ) : total === 0 ? (
          <EmptyState icon={CheckCircle2} title="No follow-ups due today" message="Nothing is due — deals, call-backs and quotations show up here on the day they need a follow-up." />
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
            {sheet.quotations.length > 0 && (
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}><FileText size={16} /> Quotations awaiting a follow-up <span>({sheet.quotations.length})</span></h2>
                <ul className={styles.list}>{sheet.quotations.map(quotationItem)}</ul>
              </section>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
