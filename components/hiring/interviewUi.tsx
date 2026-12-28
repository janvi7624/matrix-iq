'use client';

import { useState } from 'react';
import { CalendarClock, MapPin, ThumbsDown, ThumbsUp, Video } from 'lucide-react';
import Modal, { ModalCancelButton, ModalOkButton } from '@/components/ui/Modal';
import Dropdown from '@/components/ui/Dropdown';
import CommonButton from '@/components/ui/CommonButton';
import SegmentedToggle from '@/components/ui/SegmentedToggle';
import type { InterviewerRecord, InterviewRecord } from '@/lib/hiring/interviewStore';
import { DECISION_LABEL, INTERVIEW_MODES, INTERVIEW_MODE_LABEL, INTERVIEW_STATUS_LABEL, decisionOf, type InterviewDecision, type InterviewMode, type InterviewStatus } from '@/lib/hiring/pipeline';
import { Pill } from './Pills';
import { errorMessage, formatDateTime, hx } from './hiringApi';
import s from './hiring.module.css';

const STATUS_TONE: Record<InterviewStatus, 'info' | 'success' | 'neutral' | 'danger'> = { scheduled: 'info', completed: 'success', cancelled: 'neutral', no_show: 'danger' };

function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface PersonOption {
  id: string;
  name: string;
  designation?: string;
}

/** Schedule a new interview for an application, or reschedule an existing one. */
export function InterviewModal({
  applicationId,
  interview,
  people,
  candidateEmail,
  onClose,
  onSaved
}: {
  applicationId: string;
  interview?: InterviewRecord | null;
  people: PersonOption[];
  candidateEmail: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [round, setRound] = useState(interview?.round_name ?? '');
  const [mode, setMode] = useState<InterviewMode>(interview?.mode ?? 'video');
  const [when, setWhen] = useState(toLocalInput(interview?.scheduled_at));
  const [duration, setDuration] = useState(String(interview?.duration_minutes ?? 45));
  const [location, setLocation] = useState(interview?.location ?? '');
  const [instructions, setInstructions] = useState(interview?.instructions ?? '');
  const [interviewers, setInterviewers] = useState<string[]>(interview?.interviewers.map((i) => i.user_id) ?? []);
  const [sendInvite, setSendInvite] = useState(!interview);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = {
        round_name: round,
        mode,
        scheduled_at: when ? new Date(when).toISOString() : '',
        duration_minutes: Number(duration),
        location,
        instructions,
        interviewer_ids: interviewers
      };
      if (interview) {
        await hx(`/api/hr/hiring/interviews/${interview.id}`, { method: 'PATCH', json: body });
        if (sendInvite) {
          const r = await hx<{ email: { status: string; error: string } | null }>(`/api/hr/hiring/interviews/${interview.id}/invite`, { method: 'POST', json: { message } });
          onSaved(r.email?.status === 'sent' ? 'Interview updated and the candidate was emailed' : `Interview updated — email ${r.email?.status ?? 'not sent'}${r.email?.error ? `: ${r.email.error}` : ''}`);
          return;
        }
        onSaved('Interview updated');
      } else {
        const r = await hx<{ email: { status: string; error: string } | null; movedToInterview: boolean }>(`/api/hr/hiring/applications/${applicationId}/interviews`, {
          method: 'POST',
          json: { ...body, sendInvite, message }
        });
        const emailNote = !sendInvite ? '' : r.email?.status === 'sent' ? ' and the invitation was emailed' : ` — invitation ${r.email?.status ?? 'not sent'}${r.email?.error ? `: ${r.email.error}` : ''}`;
        onSaved(`Interview scheduled${emailNote}`);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={interview ? 'Reschedule interview' : 'Schedule interview'}
      ariaLabel={interview ? 'Reschedule interview' : 'Schedule interview'}
      onClose={onClose}
      size="wide"
      dismissible={!busy}
      footer={
        <>
          <ModalCancelButton onClick={onClose} disabled={busy}>Cancel</ModalCancelButton>
          <ModalOkButton onClick={save} disabled={busy}>{busy ? 'Saving…' : interview ? 'Save' : 'Schedule'}</ModalOkButton>
        </>
      }
    >
      <div className={s.form}>
        {error ? <div className={`${s.notice} ${s.noticeDanger}`} role="alert">{error}</div> : null}
        <div className={s.formGrid}>
          <label className={s.field}>
            Round *
            <input value={round} onChange={(e) => setRound(e.target.value)} maxLength={120} placeholder="e.g. Technical round" autoFocus />
          </label>
          <label className={s.field}>
            Mode
            <select value={mode} onChange={(e) => setMode(e.target.value as InterviewMode)}>
              {INTERVIEW_MODES.map((m) => <option key={m} value={m}>{INTERVIEW_MODE_LABEL[m]}</option>)}
            </select>
          </label>
          <label className={s.field}>
            Date and time *
            <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
          </label>
          <label className={s.field}>
            Duration (minutes)
            <input type="number" min={10} max={480} step={5} value={duration} onChange={(e) => setDuration(e.target.value)} />
          </label>
          <label className={`${s.field} ${s.full}`}>
            {mode === 'video' ? 'Meeting link' : mode === 'in_person' ? 'Address *' : 'Phone details'}
            <input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={400} placeholder={mode === 'video' ? 'https://' : ''} />
          </label>
          <div className={`${s.field} ${s.full}`}>
            Interviewers *
            <Dropdown
              multiselect
              searchable
              value={interviewers}
              onChange={setInterviewers}
              placeholder="Choose interviewers"
              options={people.map((p) => ({ value: p.id, label: p.name, description: p.designation }))}
              ariaLabel="Interviewers"
              fullWidth
            />
            <span className={s.hint}>Interviewers are notified, see this interview and can approve, reject or ask to reschedule.</span>
          </div>
          <label className={`${s.field} ${s.full}`}>
            Instructions for the candidate
            <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={3000} rows={3} />
          </label>
          <label className={`${s.check} ${s.full}`}>
            <input type="checkbox" checked={sendInvite} onChange={(e) => setSendInvite(e.target.checked)} />
            <span>
              Email the {interview ? 'updated ' : ''}invitation to the candidate {candidateEmail ? <span className={s.muted}>({candidateEmail})</span> : null}
            </span>
          </label>
          {sendInvite ? (
            <label className={`${s.field} ${s.full}`}>
              Personal message (optional)
              <textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={3000} rows={2} />
            </label>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

/** Approve or reject the candidate after an interview — the interviewer's own call, or HR recording it on their behalf. */
export function DecisionModal({
  interview,
  userId,
  userName,
  decision: initialDecision,
  onBehalf,
  onClose,
  onSaved
}: {
  interview: InterviewRecord;
  userId: string;
  userName: string;
  decision?: InterviewDecision;
  onBehalf: boolean;
  onClose: () => void;
  onSaved: (decision: InterviewDecision) => void;
}) {
  const current = interview.interviewers.find((i) => i.user_id === userId);
  const [decision, setDecision] = useState<InterviewDecision>(initialDecision ?? (current?.recommendation ? decisionOf(current.recommendation) || 'approved' : 'approved'));
  const [strong, setStrong] = useState(current?.recommendation === 'strong_hire' || current?.recommendation === 'strong_no_hire');
  const [rating, setRating] = useState(String(current?.rating ?? ''));
  const [text, setText] = useState(current?.feedback ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reject = decision === 'rejected';

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const recommendation = reject ? (strong ? 'strong_no_hire' : 'no_hire') : strong ? 'strong_hire' : 'hire';
      await hx(`/api/hr/hiring/interviews/${interview.id}/feedback`, {
        method: 'POST',
        json: { rating: rating ? Number(rating) : null, recommendation, feedback: text, ...(onBehalf ? { userId } : {}) }
      });
      onSaved(decision);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`${reject ? 'Reject' : 'Approve'} candidate — ${interview.round_name}`}
      ariaLabel="Interview decision"
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          <ModalCancelButton onClick={onClose} disabled={busy}>Cancel</ModalCancelButton>
          <ModalOkButton onClick={save} disabled={busy}>{busy ? 'Saving…' : reject ? 'Reject candidate' : 'Approve candidate'}</ModalOkButton>
        </>
      }
    >
      <div className={s.form}>
        {error ? <div className={`${s.notice} ${s.noticeDanger}`} role="alert">{error}</div> : null}
        <p className={s.muted}>
          {interview.candidate_name} · {formatDateTime(interview.scheduled_at)} · {onBehalf ? `recorded for ${userName}` : 'your decision'}
        </p>
        <div className={s.field}>
          Decision
          <SegmentedToggle<InterviewDecision>
            value={decision}
            onChange={setDecision}
            options={[
              { value: 'approved', label: 'Approve' },
              { value: 'rejected', label: 'Reject' }
            ]}
          />
        </div>
        <label className={s.check}>
          <input type="checkbox" checked={strong} onChange={(e) => setStrong(e.target.checked)} />
          <span>{reject ? 'Strongly against hiring' : 'Strongly recommend hiring'}</span>
        </label>
        <label className={s.field}>
          Rating (optional)
          <select value={rating} onChange={(e) => setRating(e.target.value)}>
            <option value="">—</option>
            {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} — {['', 'Poor', 'Below average', 'Average', 'Good', 'Excellent'][n]}</option>)}
          </select>
        </label>
        <label className={s.field}>
          {reject ? 'Reason for rejecting *' : 'Remarks (optional)'}
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} maxLength={6000} placeholder={reject ? 'What was missing — HR sees this' : 'Strengths and anything HR should know'} />
        </label>
        <span className={s.hint}>HR sees your decision straight away. It does not move the candidate — HR does that.</span>
      </div>
    </Modal>
  );
}

/** An interviewer asks HR to move the interview: a suggested time and the reason. */
function RescheduleRequestModal({ interview, onClose, onSaved }: { interview: InterviewRecord; onClose: () => void; onSaved: () => void }) {
  const [when, setWhen] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await hx(`/api/hr/hiring/interviews/${interview.id}/reschedule`, { method: 'POST', json: { proposed_at: when ? new Date(when).toISOString() : '', note } });
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Request reschedule — ${interview.round_name}`}
      ariaLabel="Request reschedule"
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          <ModalCancelButton onClick={onClose} disabled={busy}>Cancel</ModalCancelButton>
          <ModalOkButton onClick={save} disabled={busy}>{busy ? 'Sending…' : 'Send to HR'}</ModalOkButton>
        </>
      }
    >
      <div className={s.form}>
        {error ? <div className={`${s.notice} ${s.noticeDanger}`} role="alert">{error}</div> : null}
        <p className={s.muted}>
          {interview.candidate_name} · now {formatDateTime(interview.scheduled_at)}
        </p>
        <label className={s.field}>
          Suggested date and time *
          <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} autoFocus />
        </label>
        <label className={s.field}>
          Reason *
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} placeholder="e.g. I am travelling that day" />
        </label>
        <span className={s.hint}>HR is notified and moves the interview; the candidate is emailed only when HR confirms the new time.</span>
      </div>
    </Modal>
  );
}

function DecisionPill({ p }: { p: InterviewerRecord }) {
  const d = p.recommendation ? decisionOf(p.recommendation) : '';
  if (!d) return null;
  const strong = p.recommendation === 'strong_hire' || p.recommendation === 'strong_no_hire';
  return <Pill tone={d === 'rejected' ? 'danger' : 'success'}>{strong ? `Strongly ${DECISION_LABEL[d].toLowerCase()}` : DECISION_LABEL[d]}</Pill>;
}

/**
 * One interview with its interviewers' decisions. Interviewers approve,
 * reject or ask to reschedule their own round; HR sees every answer and any
 * reschedule request, and can act on it. `showAll` = false shows a viewer only
 * their own line (interviewer-level users).
 */
export function InterviewCard({
  interview,
  viewerId,
  canManage,
  showAll = true,
  onChanged,
  onReschedule,
  onStatus
}: {
  interview: InterviewRecord;
  viewerId: string;
  canManage: boolean;
  showAll?: boolean;
  /** After a decision / request saved here: toast the message and reload. */
  onChanged: (message: string) => void;
  /** HR: open the schedule form (with the proposed time when answering a request). */
  onReschedule?: (iv: InterviewRecord) => void;
  onStatus?: (iv: InterviewRecord, status: InterviewStatus) => void;
}) {
  const [deciding, setDeciding] = useState<{ userId: string; userName: string; decision?: InterviewDecision } | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  const mine = interview.interviewers.find((i) => i.user_id === viewerId);
  const people = showAll ? interview.interviewers : interview.interviewers.filter((i) => i.user_id === viewerId);
  const live = interview.status !== 'cancelled';
  const requests = canManage && interview.status === 'scheduled' ? interview.interviewers.filter((i) => i.reschedule) : [];
  const myDecision = mine?.recommendation ? decisionOf(mine.recommendation) : '';

  async function dismiss(userId: string) {
    setBusy(true);
    setCardError(null);
    try {
      await hx(`/api/hr/hiring/interviews/${interview.id}/reschedule`, { method: 'DELETE', json: { userId } });
      onChanged('Reschedule request declined');
    } catch (e) {
      setCardError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={s.feedback}>
      <div className={s.krow}>
        <strong>{interview.round_name}</strong>
        <Pill tone={STATUS_TONE[interview.status]}>{INTERVIEW_STATUS_LABEL[interview.status]}</Pill>
      </div>
      <div className={s.actions} style={{ gap: 14 }}>
        <span className={s.small}><CalendarClock size={13} aria-hidden /> {formatDateTime(interview.scheduled_at)} · {interview.duration_minutes} min</span>
        <span className={s.small}>{interview.mode === 'video' ? <Video size={13} aria-hidden /> : <MapPin size={13} aria-hidden />} {INTERVIEW_MODE_LABEL[interview.mode]}</span>
        {interview.location ? (
          /^https?:\/\//i.test(interview.location) ? (
            <a className={s.small} href={interview.location} target="_blank" rel="noopener noreferrer">{interview.location}</a>
          ) : (
            <span className={s.small}>{interview.location}</span>
          )
        ) : null}
        {canManage ? <span className={s.muted}>{interview.invite_sent_at ? `Invite sent ${formatDateTime(interview.invite_sent_at)}` : 'Invite not emailed'}</span> : null}
      </div>
      {!showAll && interview.instructions ? <p className={s.prose} style={{ marginTop: 6 }}>{interview.instructions}</p> : null}

      {cardError ? <div className={`${s.notice} ${s.noticeDanger}`} role="alert">{cardError}</div> : null}
      {requests.map((p) => (
        <div key={`rq-${p.user_id}`} className={`${s.notice} ${s.noticeWarn}`} role="status">
          <strong>{p.name}</strong> asked to move this to <strong>{formatDateTime(p.reschedule!.proposed_at)}</strong>
          {p.reschedule!.note ? <> — {p.reschedule!.note}</> : null}
          <div className={s.actions} style={{ marginTop: 6 }}>
            {onReschedule ? (
              <CommonButton size="sm" variant="primary" onClick={() => onReschedule({ ...interview, scheduled_at: p.reschedule!.proposed_at })} disabled={busy}>
                Reschedule
              </CommonButton>
            ) : null}
            <CommonButton size="sm" variant="ghost" onClick={() => dismiss(p.user_id)} disabled={busy}>Decline request</CommonButton>
          </div>
        </div>
      ))}

      <ul className={s.list} style={{ gap: 8 }}>
        {people.map((p) => (
          <li key={p.user_id}>
            <strong>{p.user_id === viewerId ? 'You' : p.name}</strong>{' '}
            {p.submitted_at ? (
              <>
                <DecisionPill p={p} />{' '}
                {p.rating ? <span className={s.stars} aria-label={`${p.rating} out of 5`}>{'★'.repeat(p.rating)}{'☆'.repeat(5 - p.rating)}</span> : null}{' '}
                <span className={s.muted}>{formatDateTime(p.submitted_at)}</span>
                {p.feedback ? <p className={s.prose} style={{ marginTop: 4 }}>{p.feedback}</p> : null}
              </>
            ) : (
              <span className={s.muted}>Awaiting decision</span>
            )}
            {p.user_id === viewerId && p.reschedule ? (
              <p className={s.muted} style={{ marginTop: 4 }}>You asked HR to move this to {formatDateTime(p.reschedule.proposed_at)} — waiting for HR.</p>
            ) : null}
            {canManage && p.user_id !== viewerId && live ? (
              <>
                {' '}
                <button type="button" className={s.linkBtn} onClick={() => setDeciding({ userId: p.user_id, userName: p.name })}>
                  {p.submitted_at ? 'Edit' : 'Record'} on their behalf
                </button>
              </>
            ) : null}
          </li>
        ))}
      </ul>

      <div className={s.actions}>
        {mine && live ? (
          myDecision ? (
            <CommonButton size="sm" variant="outlined" onClick={() => setDeciding({ userId: viewerId, userName: mine.name })}>Change my decision</CommonButton>
          ) : (
            <>
              <CommonButton size="sm" variant="success" leadingIcon={<ThumbsUp size={14} />} onClick={() => setDeciding({ userId: viewerId, userName: mine.name, decision: 'approved' })}>
                Approve
              </CommonButton>
              <CommonButton size="sm" variant="destructive" leadingIcon={<ThumbsDown size={14} />} onClick={() => setDeciding({ userId: viewerId, userName: mine.name, decision: 'rejected' })}>
                Reject
              </CommonButton>
            </>
          )
        ) : null}
        {mine && interview.status === 'scheduled' && !mine.reschedule ? (
          <CommonButton size="sm" variant="ghost" leadingIcon={<CalendarClock size={14} />} onClick={() => setRequesting(true)}>Request reschedule</CommonButton>
        ) : null}
        {canManage && interview.status === 'scheduled' ? (
          <>
            {onReschedule ? <CommonButton size="sm" variant="outlined" onClick={() => onReschedule(interview)}>Reschedule</CommonButton> : null}
            {onStatus ? (
              <>
                <CommonButton size="sm" variant="ghost" onClick={() => onStatus(interview, 'completed')}>Mark completed</CommonButton>
                <CommonButton size="sm" variant="ghost" onClick={() => onStatus(interview, 'no_show')}>No-show</CommonButton>
                <CommonButton size="sm" variant="ghost" onClick={() => onStatus(interview, 'cancelled')}>Cancel</CommonButton>
              </>
            ) : null}
          </>
        ) : null}
      </div>

      {deciding ? (
        <DecisionModal
          interview={interview}
          userId={deciding.userId}
          userName={deciding.userName}
          decision={deciding.decision}
          onBehalf={deciding.userId !== viewerId}
          onClose={() => setDeciding(null)}
          onSaved={(d) => {
            setDeciding(null);
            onChanged(d === 'approved' ? 'Candidate approved — HR has been notified' : 'Candidate rejected — HR has been notified');
          }}
        />
      ) : null}
      {requesting ? (
        <RescheduleRequestModal
          interview={interview}
          onClose={() => setRequesting(false)}
          onSaved={() => {
            setRequesting(false);
            onChanged('Reschedule request sent to HR');
          }}
        />
      ) : null}
    </div>
  );
}
