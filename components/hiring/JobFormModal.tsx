'use client';

import { useState } from 'react';
import Modal, { ModalCancelButton, ModalOkButton } from '@/components/ui/Modal';
import type { JobRecord } from '@/lib/hiring/jobStore';
import { EMPLOYMENT_TYPES, EMPLOYMENT_TYPE_LABEL, WORK_MODES, WORK_MODE_LABEL } from '@/lib/hiring/pipeline';
import { errorMessage, hx } from './hiringApi';
import type { HiringOptions } from './useHiringOptions';
import s from './hiring.module.css';

type Form = Record<string, string | boolean>;

function initial(job: JobRecord | null): Form {
  return {
    title: job?.title ?? '',
    department_id: job?.department_id ?? '',
    employment_type: job?.employment_type ?? 'full_time',
    work_mode: job?.work_mode ?? 'onsite',
    location: job?.location ?? '',
    summary: job?.summary ?? '',
    description: job?.description ?? '',
    responsibilities: job?.responsibilities ?? '',
    required_skills: (job?.required_skills ?? []).join(', '),
    preferred_skills: (job?.preferred_skills ?? []).join(', '),
    min_experience: job ? String(job.min_experience) : '0',
    max_experience: job?.max_experience === null || job?.max_experience === undefined ? '' : String(job.max_experience),
    qualifications: job?.qualifications ?? '',
    salary_min: job?.salary_min === null || job?.salary_min === undefined ? '' : String(job.salary_min),
    salary_max: job?.salary_max === null || job?.salary_max === undefined ? '' : String(job.salary_max),
    salary_currency: job?.salary_currency ?? 'INR',
    salary_period: job?.salary_period ?? 'year',
    salary_visible: job?.salary_visible ?? false,
    vacancies: job ? String(job.vacancies) : '1',
    deadline: job?.deadline ?? '',
    hiring_manager_id: job?.hiring_manager_id ?? ''
  };
}

export default function JobFormModal({ job, options, onClose, onSaved }: { job: JobRecord | null; options: HiringOptions; onClose: () => void; onSaved: (job: JobRecord) => void }) {
  const [form, setForm] = useState<Form>(() => initial(job));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value }));
  const val = (k: string) => String(form[k] ?? '');

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = { ...form, department_id: form.department_id || null, hiring_manager_id: form.hiring_manager_id || null };
      const res = job
        ? await hx<{ job: JobRecord }>(`/api/hr/hiring/jobs/${job.id}`, { method: 'PATCH', json: body })
        : await hx<{ job: JobRecord }>('/api/hr/hiring/jobs', { method: 'POST', json: body });
      onSaved(res.job);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={job ? `Edit ${job.job_code}` : 'New job'}
      ariaLabel={job ? 'Edit job' : 'Create a job'}
      onClose={onClose}
      size="wide"
      dismissible={!busy}
      footer={
        <>
          <ModalCancelButton onClick={onClose} disabled={busy}>Cancel</ModalCancelButton>
          <ModalOkButton onClick={save} disabled={busy}>
            {busy ? 'Saving…' : job ? 'Save changes' : 'Create job (draft)'}
          </ModalOkButton>
        </>
      }
    >
      <div className={s.form}>
        {error ? <div className={`${s.notice} ${s.noticeDanger}`} role="alert">{error}</div> : null}
        {!job ? <p className={s.muted}>New jobs start as drafts. Publish one to open its application link and careers page listing.</p> : null}
        <div className={s.formGrid}>
          <label className={`${s.field} ${s.full}`}>
            Job title *
            <input value={val('title')} onChange={set('title')} maxLength={160} autoFocus />
          </label>
          <label className={s.field}>
            Department
            <select value={val('department_id')} onChange={set('department_id')}>
              <option value="">—</option>
              {options.departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </label>
          <label className={s.field}>
            Hiring manager
            <select value={val('hiring_manager_id')} onChange={set('hiring_manager_id')}>
              <option value="">—</option>
              {options.users.map((u) => (
                <option key={u.id} value={u.id}>{u.name}{u.designation ? ` — ${u.designation}` : ''}</option>
              ))}
            </select>
            <span className={s.hint}>Sees this job&apos;s candidates and is told about new applications.</span>
          </label>
          <label className={s.field}>
            Employment type
            <select value={val('employment_type')} onChange={set('employment_type')}>
              {EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{EMPLOYMENT_TYPE_LABEL[t]}</option>)}
            </select>
          </label>
          <label className={s.field}>
            Work mode
            <select value={val('work_mode')} onChange={set('work_mode')}>
              {WORK_MODES.map((m) => <option key={m} value={m}>{WORK_MODE_LABEL[m]}</option>)}
            </select>
          </label>
          <label className={s.field}>
            Location
            <input value={val('location')} onChange={set('location')} maxLength={160} placeholder="e.g. Ahmedabad" />
          </label>
          <label className={s.field}>
            Openings
            <input type="number" min={1} max={1000} value={val('vacancies')} onChange={set('vacancies')} />
          </label>
          <label className={`${s.field} ${s.full}`}>
            Short summary
            <input value={val('summary')} onChange={set('summary')} maxLength={400} placeholder="One line shown on the careers listing" />
          </label>
          <label className={`${s.field} ${s.full}`}>
            Job description *
            <textarea value={val('description')} onChange={set('description')} rows={6} />
            <span className={s.hint}>The AI compares each resume against the description, skills, experience and qualifications.</span>
          </label>
          <label className={`${s.field} ${s.full}`}>
            Responsibilities
            <textarea value={val('responsibilities')} onChange={set('responsibilities')} rows={4} />
          </label>
          <label className={s.field}>
            Required skills *
            <input value={val('required_skills')} onChange={set('required_skills')} placeholder="Comma separated" />
          </label>
          <label className={s.field}>
            Preferred skills
            <input value={val('preferred_skills')} onChange={set('preferred_skills')} placeholder="Comma separated" />
          </label>
          <label className={s.field}>
            Minimum experience (years)
            <input type="number" min={0} max={60} step={0.5} value={val('min_experience')} onChange={set('min_experience')} />
          </label>
          <label className={s.field}>
            Maximum experience (years)
            <input type="number" min={0} max={60} step={0.5} value={val('max_experience')} onChange={set('max_experience')} placeholder="No limit" />
          </label>
          <label className={`${s.field} ${s.full}`}>
            Qualifications
            <textarea value={val('qualifications')} onChange={set('qualifications')} rows={3} placeholder="Degrees, certifications" />
          </label>
          <label className={s.field}>
            Salary from
            <input type="number" min={0} value={val('salary_min')} onChange={set('salary_min')} />
          </label>
          <label className={s.field}>
            Salary to
            <input type="number" min={0} value={val('salary_max')} onChange={set('salary_max')} />
          </label>
          <label className={s.field}>
            Currency
            <input value={val('salary_currency')} onChange={set('salary_currency')} maxLength={3} />
          </label>
          <label className={s.field}>
            Per
            <select value={val('salary_period')} onChange={set('salary_period')}>
              <option value="year">Year</option>
              <option value="month">Month</option>
              <option value="hour">Hour</option>
            </select>
          </label>
          <label className={`${s.check} ${s.full}`}>
            <input type="checkbox" checked={Boolean(form.salary_visible)} onChange={set('salary_visible')} />
            Show the salary range on the careers page
          </label>
          <label className={s.field}>
            Application deadline
            <input type="date" value={val('deadline')} onChange={set('deadline')} />
            <span className={s.hint}>Applications close after this day (IST). Leave empty for no deadline.</span>
          </label>
        </div>
      </div>
    </Modal>
  );
}
