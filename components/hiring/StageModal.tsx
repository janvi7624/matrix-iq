'use client';

import { useState } from 'react';
import Modal, { ModalCancelButton, ModalOkButton } from '@/components/ui/Modal';
import { EMAIL_KIND_LABEL, STAGE_EMAIL, STAGE_LABEL, type Stage } from '@/lib/hiring/pipeline';
import { errorMessage, hx } from './hiringApi';
import s from './hiring.module.css';

/** What the stage dialog needs to know about the application. */
export interface StageSubject {
  id: string;
  stage: Stage;
  ai_score: number | null;
  candidate: { name: string; email: string };
}

// The words on the stage buttons — the decision HR is taking, not the stage name.
export const STAGE_ACTION: Partial<Record<Stage, string>> = {
  hr_review: 'Move to HR review',
  shortlisted: 'Shortlist',
  interview: 'Move to interview',
  selected: 'Select',
  hired: 'Mark hired',
  rejected: 'Reject',
  on_hold: 'Put on hold',
  withdrawn: 'Mark withdrawn',
  received: 'Back to received',
  ai_analysis: 'Back to AI analysis'
};

export default function StageModal({ application, to, onClose, onDone }: { application: StageSubject; to: Stage; onClose: () => void; onDone: (msg: string) => void }) {
  const kind = STAGE_EMAIL[to];
  const [note, setNote] = useState('');
  const [sendEmail, setSendEmail] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsNote = to === 'rejected' || to === 'on_hold';

  async function save() {
    if (needsNote && !note.trim()) {
      setError('Add a short internal reason.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await hx<{ email: { status: string; error: string } | null }>(`/api/hr/hiring/applications/${application.id}/stage`, { method: 'POST', json: { to, note, sendEmail, message } });
      const emailNote = !sendEmail || !kind ? '' : r.email?.status === 'sent' ? ' — the candidate was emailed' : ` — email ${r.email?.status ?? 'not sent'}${r.email?.error ? `: ${r.email.error}` : ''}`;
      onDone(`${application.candidate.name} moved to ${STAGE_LABEL[to]}${emailNote}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`${STAGE_ACTION[to] || STAGE_LABEL[to]} — ${application.candidate.name}`}
      ariaLabel="Change stage"
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          <ModalCancelButton onClick={onClose} disabled={busy}>Cancel</ModalCancelButton>
          <ModalOkButton onClick={save} disabled={busy}>{busy ? 'Saving…' : STAGE_ACTION[to] || 'Confirm'}</ModalOkButton>
        </>
      }
    >
      <div className={s.form}>
        {error ? <div className={`${s.notice} ${s.noticeDanger}`} role="alert">{error}</div> : null}
        <p className={s.muted}>
          {STAGE_LABEL[application.stage]} → <strong>{STAGE_LABEL[to]}</strong>. This is your decision; the AI score ({application.ai_score === null ? 'not scored' : Math.round(application.ai_score)}) is advisory.
        </p>
        <label className={s.field}>
          Internal note{needsNote ? ' *' : ''}
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3} placeholder="Why — kept in the status history, never sent to the candidate" />
        </label>
        {kind ? (
          <>
            <label className={s.check}>
              <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
              <span>
                Email the candidate the “{EMAIL_KIND_LABEL[kind]}” message <span className={s.muted}>({application.candidate.email})</span>
              </span>
            </label>
            {sendEmail ? (
              <label className={s.field}>
                Personal message (optional)
                <textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={3000} rows={3} />
              </label>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  );
}

