'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Lock, MessageSquareText, Send, Star, XCircle } from 'lucide-react';
import AppShell from './AppShell';
import PageBackButton from './ui/PageBackButton';
import CommonButton from './ui/CommonButton';
import { SkeletonForm } from './ui/Skeleton';
import ff from './feedbackFormFill.module.css';
import { ProductFeedbackFormRecord } from '@/lib/types';

interface FeedbackFormFillViewProps {
  formId: string;
}

const RATING_WORDS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

function initialsOf(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export default function FeedbackFormFillView({ formId }: FeedbackFormFillViewProps) {
  const [form, setForm] = useState<ProductFeedbackFormRecord | null>(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [answers, setAnswers] = useState<Record<string, string | number>>({});
  const [hoverRating, setHoverRating] = useState<{ id: string; n: number } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    fetch(`/api/feedback-forms/${formId}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(setForm)
      .catch(() => setLoadError('This form could not be found, or no longer exists.'));
  }, [formId]);

  async function handleSubmit() {
    setSubmitting(true);
    setError('');
    try {
      const response = await fetch(`/api/feedback-forms/${formId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setError(body?.error || 'Could not submit your response.');
        return;
      }
      setSubmitted(true);
    } catch {
      setError('Could not reach the server.');
    } finally {
      setSubmitting(false);
    }
  }

  const set = (id: string, v: string | number) => setAnswers((a) => ({ ...a, [id]: v }));
  const answered = form ? form.questions.filter((q) => answers[q.id] !== undefined && answers[q.id] !== '').length : 0;
  const total = form?.questions.length ?? 0;
  const pct = total ? Math.round((answered / total) * 100) : 0;

  let content: React.ReactNode;
  if (loadError) {
    content = (
      <div className={`${ff.state} ${ff.stateBad}`}>
        <XCircle size={40} aria-hidden="true" />
        <h2>Form not available</h2>
        <p>{loadError}</p>
      </div>
    );
  } else if (!form) {
    content = <div className={ff.card}><SkeletonForm fields={4} /></div>;
  } else if (submitted) {
    content = (
      <div className={`${ff.state} ${ff.stateOk}`}>
        <CheckCircle2 size={44} aria-hidden="true" />
        <h2>Thank you!</h2>
        <p>Your response to <strong>{form.title}</strong> has been recorded and sent to {form.pm_name || 'the Product Manager'}.</p>
      </div>
    );
  } else if (form.status === 'closed') {
    content = (
      <div className={ff.state}>
        <Lock size={40} aria-hidden="true" />
        <h2>This form is closed</h2>
        <p><strong>{form.title}</strong> is no longer accepting responses.</p>
      </div>
    );
  } else {
    content = (
      <div className={ff.card}>
        {/* ---- Header ---- */}
        <header className={ff.head}>
          <PageBackButton />
          <span className={ff.headIcon}><MessageSquareText size={22} aria-hidden="true" /></span>
          <div className={ff.headText}>
            <h2 className={ff.title}>{form.title}</h2>
            {form.description && <p className={ff.desc}>{form.description}</p>}
            <span className={ff.asker}>
              <span className={ff.askerAvatar} aria-hidden="true">{initialsOf(form.pm_name)}</span>
              Asked by <strong>{form.pm_name || 'a Product Manager'}</strong>
            </span>
          </div>
        </header>

        <div className={ff.progress} aria-label={`${answered} of ${total} answered`}>
          <span className={ff.progressTrack}><span className={ff.progressFill} style={{ width: `${pct}%` }} /></span>
          <span className={ff.progressText}>{answered}/{total} answered</span>
        </div>

        {/* ---- Questions ---- */}
        <ol className={ff.questions}>
          {form.questions.map((q, i) => {
            const value = answers[q.id];
            const done = value !== undefined && value !== '';
            return (
              <li key={q.id} className={`${ff.question} ${done ? ff.questionDone : ''}`}>
                <span className={ff.qNum}>{done ? <CheckCircle2 size={15} /> : i + 1}</span>
                <div className={ff.qBody}>
                  <label className={ff.qLabel} htmlFor={`q-${q.id}`}>{q.label}</label>

                  {q.type === 'text' && (
                    <textarea
                      id={`q-${q.id}`}
                      className={ff.textarea}
                      rows={3}
                      placeholder="Type your answer…"
                      value={(value as string) || ''}
                      onChange={(e) => set(q.id, e.target.value)}
                    />
                  )}

                  {q.type === 'rating' && (
                    <div className={ff.rating} role="radiogroup" aria-label={q.label} onMouseLeave={() => setHoverRating(null)}>
                      {[1, 2, 3, 4, 5].map((n) => {
                        const shown = hoverRating?.id === q.id ? hoverRating.n : Number(value) || 0;
                        return (
                          <button
                            key={n}
                            type="button"
                            role="radio"
                            aria-checked={value === n}
                            aria-label={`${n} — ${RATING_WORDS[n]}`}
                            className={`${ff.star} ${n <= shown ? ff.starOn : ''}`}
                            onMouseEnter={() => setHoverRating({ id: q.id, n })}
                            onClick={() => set(q.id, n)}
                          >
                            <Star size={26} />
                          </button>
                        );
                      })}
                      <span className={ff.ratingWord}>
                        {RATING_WORDS[hoverRating?.id === q.id ? hoverRating.n : Number(value) || 0] || 'Tap a star'}
                      </span>
                    </div>
                  )}

                  {q.type === 'choice' && (
                    <div className={ff.choices} role="radiogroup" aria-label={q.label}>
                      {(q.options || []).map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          role="radio"
                          aria-checked={value === opt}
                          className={`${ff.choice} ${value === opt ? ff.choiceOn : ''}`}
                          onClick={() => set(q.id, value === opt ? '' : opt)}
                        >
                          <span className={ff.choiceDot} aria-hidden="true" />
                          {opt}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>

        {error && <div className={ff.error} role="alert"><XCircle size={16} aria-hidden="true" /> {error}</div>}

        <footer className={ff.foot}>
          <span className={ff.footNote}>Your answers go straight to {form.pm_name || 'the Product Manager'}.</span>
          <CommonButton variant="primary" leadingIcon={<Send />} loading={submitting} loadingLabel="Submitting…" onClick={handleSubmit} disabled={answered === 0}>
            Submit response
          </CommonButton>
        </footer>
      </div>
    );
  }

  return (
    <AppShell title="Feedback form" subtitle="Your answers go straight to the Product Manager who asked.">
      {/* While the form itself is open, Back is in its header. */}
      {(loadError || !form || submitted || form.status === 'closed') && (
        <div className={ff.topBar}>
          <PageBackButton />
        </div>
      )}
      <div className={ff.wrap}>{content}</div>
    </AppShell>
  );
}
