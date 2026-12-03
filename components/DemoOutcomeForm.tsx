'use client';

import { FormEvent, useState } from 'react';
import { CheckCircle2, RefreshCcw, Hourglass, XCircle, Star, Paperclip } from 'lucide-react';
import type { DemoOutcome, DemoScheduleRecord } from '@/lib/types';
import ChoiceCards, { ChoiceOption } from './ui/ChoiceCards';
import { useToast } from './ui/ToastProvider';
import { todayDateInputValue } from '@/lib/dateHelpers';
import calcStyles from './calculator.module.css';
import styles from './demoOutcome.module.css';

// "How did the demo go?" — the sales-side report, filled AFTER the demo has
// happened (see isOutcomeOpen). Used in two places with the same fields:
//   - the demo's details drawer (DemoScheduleView → DemoRow), and
//   - the pop-up raised once the DC is closed (or a virtual demo is done)
//     and no outcome has been logged yet.
// Self-contained: owns its state, uploads and PATCH; the parent only renders
// a submit button pointing at `formId` and gets the saved record back.

type Outcome = Exclude<DemoOutcome, ''>;

export const OUTCOME_OPTIONS: ChoiceOption<Outcome>[] = [
  { value: 'successful', label: 'Successful', hint: 'Client liked it — moving ahead', icon: CheckCircle2 },
  { value: 'need_followup', label: 'Need follow-up', hint: 'Questions open, another call / visit', icon: RefreshCcw },
  { value: 'pending_decision', label: 'Pending decision', hint: 'Client is still deciding', icon: Hourglass },
  { value: 'cancelled', label: 'Did not happen', hint: 'Cancelled / no-show on the day', icon: XCircle }
];

/** The demo has actually happened — the report can be filled from here on. */
export function isOutcomeOpen(record: DemoScheduleRecord): boolean {
  return record.status === 'demo_completed' || record.status === 'material_returned' || record.status === 'dc_closed';
}

/** Finished end-to-end and still no outcome: what raises the pop-up. */
export function isOutcomeDue(record: DemoScheduleRecord): boolean {
  if (record.outcome) return false;
  return record.status === 'dc_closed' || (record.mode === 'virtual' && record.status === 'demo_completed');
}

const RATING_WORDS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

export default function DemoOutcomeForm({
  record,
  formId,
  onSaved,
  onBusyChange
}: {
  record: DemoScheduleRecord;
  formId: string;
  onSaved: (updated: DemoScheduleRecord) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const toast = useToast();
  const [report, setReport] = useState({
    outcome: record.outcome,
    customerRating: record.customer_rating,
    keyQueries: record.key_queries,
    technicalChallenges: record.technical_challenges,
    unansweredQueries: record.unanswered_queries,
    suggestedNextAction: record.suggested_next_action,
    nextFollowUpDate: record.next_follow_up_date,
    attachments: record.attachments
  });
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof typeof report>(key: K, value: (typeof report)[K]) => setReport((r) => ({ ...r, [key]: value }));
  const needsFollowUpDate = report.outcome === 'need_followup' || report.outcome === 'pending_decision';

  async function handleUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    try {
      const body = new FormData();
      body.append('folder', 'demo');
      Array.from(fileList).forEach((f) => body.append('files', f));
      const response = await fetch('/api/uploads', { method: 'POST', body });
      if (!response.ok) throw new Error(String(response.status));
      const data: { urls: string[] } = await response.json();
      setReport((r) => ({ ...r, attachments: [...r.attachments, ...data.urls] }));
    } catch {
      toast.error('Could not upload one or more attachments.');
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!report.outcome) return setError('Pick how the demo went.');
    if (needsFollowUpDate && !report.nextFollowUpDate) return setError('Set the next follow-up date so this does not go cold.');
    if (!report.suggestedNextAction.trim() && report.outcome !== 'cancelled') return setError('Write the next step — what happens now with this client?');
    setError('');
    onBusyChange?.(true);
    try {
      const response = await fetch(`/api/demo-schedule/${record.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report)
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || 'Could not save the report. Please try again.');
      }
      const updated: DemoScheduleRecord = await response.json();
      toast.success('Demo report saved.');
      onSaved(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the report.');
    } finally {
      onBusyChange?.(false);
    }
  }

  return (
    <form id={formId} className={styles.form} onSubmit={handleSubmit} noValidate>
      <ChoiceCards
        step={1}
        title="How did the demo go? *"
        options={OUTCOME_OPTIONS}
        value={report.outcome}
        onChange={(v) => set('outcome', v)}
        compact
      />

      <div className={styles.row}>
        <div className={calcStyles.field}>
          <span className={calcStyles.label}>Customer rating</span>
          <div className={styles.stars} role="radiogroup" aria-label="Customer rating">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={report.customerRating === n}
                aria-label={`${n} — ${RATING_WORDS[n]}`}
                className={`${styles.star} ${n <= report.customerRating ? styles.starOn : ''}`}
                onClick={() => set('customerRating', report.customerRating === n ? 0 : n)}
              >
                <Star size={22} />
              </button>
            ))}
            <span className={styles.starWord}>{report.customerRating ? RATING_WORDS[report.customerRating] : 'Not rated'}</span>
          </div>
        </div>
        <div className={calcStyles.field}>
          <label className={calcStyles.label} htmlFor={`${formId}-fu`}>
            Next follow-up date{needsFollowUpDate && ' *'}
          </label>
          <input
            id={`${formId}-fu`}
            type="date"
            className={calcStyles.formControl}
            min={todayDateInputValue()}
            value={report.nextFollowUpDate}
            onChange={(e) => set('nextFollowUpDate', e.target.value)}
          />
        </div>
      </div>

      <div className={calcStyles.field}>
        <label className={calcStyles.label} htmlFor={`${formId}-next`}>
          Next step{report.outcome !== 'cancelled' && ' *'}
        </label>
        <textarea
          id={`${formId}-next`}
          className={calcStyles.formControl}
          rows={2}
          placeholder="e.g. Send revised quotation for 6 rooms by Friday; CTO wants a pilot in one room"
          value={report.suggestedNextAction}
          onChange={(e) => set('suggestedNextAction', e.target.value)}
        />
      </div>

      <details className={styles.more} open={!!(report.keyQueries || report.technicalChallenges || report.unansweredQueries)}>
        <summary>More details — client questions &amp; technical issues</summary>
        <div className={styles.grid2}>
          <div className={calcStyles.field}>
            <label className={calcStyles.label} htmlFor={`${formId}-kq`}>Key queries from the client</label>
            <textarea id={`${formId}-kq`} className={calcStyles.formControl} rows={2} value={report.keyQueries} onChange={(e) => set('keyQueries', e.target.value)} />
          </div>
          <div className={calcStyles.field}>
            <label className={calcStyles.label} htmlFor={`${formId}-tc`}>Technical challenges</label>
            <textarea id={`${formId}-tc`} className={calcStyles.formControl} rows={2} value={report.technicalChallenges} onChange={(e) => set('technicalChallenges', e.target.value)} />
          </div>
          <div className={calcStyles.field}>
            <label className={calcStyles.label} htmlFor={`${formId}-uq`}>Questions we could not answer</label>
            <textarea id={`${formId}-uq`} className={calcStyles.formControl} rows={2} value={report.unansweredQueries} onChange={(e) => set('unansweredQueries', e.target.value)} />
          </div>
          <div className={calcStyles.field}>
            <span className={calcStyles.label}>Photos / documents</span>
            <label className={styles.upload}>
              <Paperclip size={16} />
              {uploading ? 'Uploading…' : 'Attach files'}
              <input type="file" multiple disabled={uploading} onChange={(e) => handleUpload(e.target.files)} />
            </label>
            {report.attachments.length > 0 && (
              <ul className={styles.files}>
                {report.attachments.map((url) => (
                  <li key={url}>
                    <a href={url} target="_blank" rel="noreferrer">{url.split('/').pop()}</a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </details>

      {error && <div className={styles.error} role="alert">{error}</div>}
    </form>
  );
}
