'use client';

import { useState } from 'react';
import CommonButton from '../ui/CommonButton';
import Modal from '../ui/Modal';
import Textarea from '../ui/Textarea';
import { useToast } from '../ui/ToastProvider';
import { MAX_REPLY_CHARS, NOT_NOW_PAUSE_DAYS, REPLY_LABEL, REPLY_OUTCOMES, type ReplyOutcome } from '@/lib/acquisition/reply';
import styles from './acquisition.module.css';

const EFFECT: Record<ReplyOutcome, string> = {
  interested: 'Alerts the lead’s owner and stops the follow-up drafts.',
  not_now: `Pauses the follow-up drafts for ${NOT_NOW_PAUSE_DAYS} days.`,
  not_interested: 'Stops the follow-up drafts.'
};

export default function LogReplyModal({ prospectId, onClose, onDone }: { prospectId: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [outcome, setOutcome] = useState<ReplyOutcome | ''>('');
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setErr('');
    try {
      const res = await fetch(`/api/acquisition/prospects/${prospectId}/reply`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ outcome, text })
      });
      const r = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(r?.error || `Request failed (${res.status})`);
      toast.success(['Reply logged.', r.alerted && 'The lead’s owner was alerted.', r.withdrawn && 'The follow-up waiting for approval was withdrawn.'].filter(Boolean).join(' '));
      onDone();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title="Log reply" ariaLabel="Log reply" onClose={onClose}
      footer={<><CommonButton variant="ghost" onClick={onClose}>Cancel</CommonButton><CommonButton variant="primary" loading={busy} disabled={!outcome} onClick={save}>Save reply</CommonButton></>}>
      <div className={styles.body} style={{ padding: 0 }}>
        <fieldset className={styles.outcomes}>
          <legend className={styles.label}>How did they reply?</legend>
          {REPLY_OUTCOMES.map((o) => (
            <label key={o} className={styles.check}>
              <input type="radio" name="reply-outcome" value={o} checked={outcome === o} onChange={() => setOutcome(o)} />
              <span><strong>{REPLY_LABEL[o]}</strong><br /><span className={styles.muted}>{EFFECT[o]}</span></span>
            </label>
          ))}
        </fieldset>
        <label>
          <span className={styles.label}>Their reply (optional)</span>
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} maxLength={MAX_REPLY_CHARS} placeholder="Paste the reply here" />
        </label>
        <span className={styles.muted}>The text is saved in the CRM lead’s conversation, where the Lead AI can use it.</span>
        {err && <div className={styles.error} role="alert">{err}</div>}
      </div>
    </Modal>
  );
}
