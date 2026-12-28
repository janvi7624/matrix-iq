'use client';

import { useState } from 'react';
import Modal, { ModalCancelButton, ModalOkButton } from '@/components/ui/Modal';
import { ApiError, errorMessage } from './hiringApi';
import type { HiringOptions } from './useHiringOptions';
import s from './hiring.module.css';

// HR adds a candidate by hand (referral, CV received by email). Same intake
// and AI screening as the careers page; no confirmation email is sent.
export default function AddCandidateModal({ options, defaultJobId, onClose, onAdded }: { options: HiringOptions; defaultJobId?: string; onClose: () => void; onAdded: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const jobs = options.jobs.filter((j) => j.status !== 'closed');

  async function submit(form: HTMLFormElement) {
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const res = await fetch('/api/hr/hiring/applications', { method: 'POST', body: new FormData(form) });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string; fields?: Record<string, string> };
      if (!res.ok) throw new ApiError(data.error || 'Could not add the candidate.', res.status, data.fields || {});
      onAdded(data.id as string);
    } catch (e) {
      setError(errorMessage(e));
      if (e instanceof ApiError) setFields(e.fields);
    } finally {
      setBusy(false);
    }
  }

  const f = (name: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className={s.field} data-invalid={fields[name] ? 'true' : undefined}>
      {label}
      <input name={name} {...props} />
      {fields[name] ? <span className={s.fieldError}>{fields[name]}</span> : null}
    </label>
  );

  return (
    <Modal
      title="Add candidate"
      ariaLabel="Add a candidate"
      onClose={onClose}
      size="wide"
      dismissible={!busy}
      footer={
        <>
          <ModalCancelButton onClick={onClose} disabled={busy}>Cancel</ModalCancelButton>
          <ModalOkButton type="submit" form="add-candidate" disabled={busy || !jobs.length}>{busy ? 'Adding…' : 'Add candidate'}</ModalOkButton>
        </>
      }
    >
      <form
        id="add-candidate"
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          void submit(e.currentTarget);
        }}
      >
        {error ? <div className={`${s.notice} ${s.noticeDanger}`} role="alert">{error}</div> : null}
        {!jobs.length ? <div className={`${s.notice} ${s.noticeWarn}`}>Create a job first — every candidate applies to a job.</div> : null}
        <div className={s.formGrid}>
          <label className={`${s.field} ${s.full}`}>
            Job *
            <select name="job_id" defaultValue={defaultJobId && jobs.some((j) => j.id === defaultJobId) ? defaultJobId : jobs[0]?.id} required>
              {jobs.map((j) => <option key={j.id} value={j.id}>{j.title} ({j.job_code})</option>)}
            </select>
          </label>
          {f('first_name', 'First name *', { required: true, maxLength: 80 })}
          {f('last_name', 'Last name', { maxLength: 80 })}
          {f('email', 'Email *', { type: 'email', required: true, maxLength: 160 })}
          {f('phone', 'Phone *', { type: 'tel', required: true, maxLength: 30 })}
          {f('current_title', 'Current job title', { maxLength: 160 })}
          {f('current_company', 'Current company', { maxLength: 160 })}
          {f('total_experience', 'Total experience (years)', { type: 'number', min: 0, max: 60, step: 0.5 })}
          {f('location', 'Location', { maxLength: 160 })}
          <label className={s.field}>
            Source
            <select name="source" defaultValue="manual">
              <option value="manual">Added by HR</option>
              <option value="referral">Referral</option>
              <option value="linkedin">LinkedIn</option>
              <option value="naukri">Naukri</option>
              <option value="indeed">Indeed</option>
              <option value="monster">Monster</option>
              <option value="glassdoor">Glassdoor</option>
              <option value="other">Other</option>
            </select>
          </label>
          {f('skills', 'Key skills', { placeholder: 'Comma separated', maxLength: 1000 })}
          <label className={`${s.field} ${s.full}`} data-invalid={fields.resume ? 'true' : undefined}>
            Resume * <span className={s.hint}>PDF, DOC or DOCX, up to 5 MB</span>
            <input name="resume" type="file" accept=".pdf,.doc,.docx" required />
            {fields.resume ? <span className={s.fieldError}>{fields.resume}</span> : null}
          </label>
        </div>
      </form>
    </Modal>
  );
}
