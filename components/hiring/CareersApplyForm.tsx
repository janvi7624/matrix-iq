'use client';

import { useRef, useState } from 'react';
import styles from './careers.module.css';

const ACCEPT = '.pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MAX_BYTES = 5 * 1024 * 1024;

type Errors = Record<string, string>;

function Field({ name, label, required, error, hint, children }: { name: string; label: string; required?: boolean; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className={styles.field} data-invalid={error ? 'true' : undefined} htmlFor={`f-${name}`}>
      <span>
        {label} {required ? <span className={styles.req} aria-hidden>*</span> : null}
      </span>
      {children}
      {hint && !error ? <span className={styles.hint}>{hint}</span> : null}
      {error ? <span className={styles.error} id={`e-${name}`}>{error}</span> : null}
    </label>
  );
}

export default function CareersApplyForm({ slug, source }: { slug: string; source: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const local: Errors = {};
    const resume = form.get('resume');
    if (!(resume instanceof File) || resume.size === 0) local.resume = 'Attach your resume (PDF, DOC or DOCX).';
    else if (resume.size > MAX_BYTES) local.resume = 'The resume must be 5 MB or smaller.';
    else if (!/\.(pdf|docx?|DOCX?|PDF)$/.test(resume.name)) local.resume = 'Upload a PDF, DOC or DOCX file.';
    if (Object.keys(local).length) {
      setErrors(local);
      setMessage('Please check the highlighted fields.');
      return;
    }
    setBusy(true);
    setErrors({});
    setMessage(null);
    try {
      const qs = source ? `?src=${encodeURIComponent(source)}` : '';
      const res = await fetch(`/api/public/careers/jobs/${encodeURIComponent(slug)}/apply${qs}`, { method: 'POST', body: form });
      const data = (await res.json().catch(() => ({}))) as { error?: string; fields?: Errors; message?: string };
      if (!res.ok) {
        setErrors(data.fields || {});
        setMessage(data.error || 'Your application could not be sent. Please try again.');
        return;
      }
      setDone(data.message || 'Thank you — your application has been received.');
      formRef.current?.reset();
    } catch {
      setMessage('Your application could not be sent. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className={`${styles.banner} ${styles.bannerOk}`} role="status">
        {done} Our hiring team will review it and contact you about the next steps.
      </div>
    );
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate>
      {message ? <div className={`${styles.banner} ${styles.bannerError}`} role="alert" style={{ marginBottom: 12 }}>{message}</div> : null}
      <div className={styles.grid2}>
        <Field name="first_name" label="First name" required error={errors.first_name}>
          <input id="f-first_name" name="first_name" autoComplete="given-name" maxLength={80} required />
        </Field>
        <Field name="last_name" label="Last name" error={errors.last_name}>
          <input id="f-last_name" name="last_name" autoComplete="family-name" maxLength={80} />
        </Field>
        <Field name="email" label="Email" required error={errors.email}>
          <input id="f-email" name="email" type="email" autoComplete="email" maxLength={160} required />
        </Field>
        <Field name="phone" label="Phone" required error={errors.phone}>
          <input id="f-phone" name="phone" type="tel" autoComplete="tel" maxLength={30} required />
        </Field>
        <Field name="location" label="Current location" error={errors.location}>
          <input id="f-location" name="location" autoComplete="address-level2" maxLength={160} />
        </Field>
        <Field name="total_experience" label="Total experience (years)" error={errors.total_experience}>
          <input id="f-total_experience" name="total_experience" type="number" min={0} max={60} step={0.5} inputMode="decimal" />
        </Field>
        <Field name="current_company" label="Current company" error={errors.current_company}>
          <input id="f-current_company" name="current_company" autoComplete="organization" maxLength={160} />
        </Field>
        <Field name="current_title" label="Current job title" error={errors.current_title}>
          <input id="f-current_title" name="current_title" autoComplete="organization-title" maxLength={160} />
        </Field>
        <Field name="highest_qualification" label="Highest qualification" error={errors.highest_qualification}>
          <input id="f-highest_qualification" name="highest_qualification" maxLength={200} />
        </Field>
        <Field name="notice_period" label="Notice period" error={errors.notice_period}>
          <input id="f-notice_period" name="notice_period" maxLength={60} placeholder="e.g. 30 days" />
        </Field>
        <Field name="expected_salary" label="Expected salary" error={errors.expected_salary}>
          <input id="f-expected_salary" name="expected_salary" maxLength={60} />
        </Field>
        <Field name="linkedin_url" label="LinkedIn profile" error={errors.linkedin_url}>
          <input id="f-linkedin_url" name="linkedin_url" type="url" maxLength={300} placeholder="https://" />
        </Field>
      </div>
      <Field name="skills" label="Key skills" hint="Separate with commas" error={errors.skills}>
        <input id="f-skills" name="skills" maxLength={1000} />
      </Field>
      <Field name="portfolio_url" label="Portfolio / website" error={errors.portfolio_url}>
        <input id="f-portfolio_url" name="portfolio_url" type="url" maxLength={300} placeholder="https://" />
      </Field>
      <Field name="cover_letter" label="Cover letter" error={errors.cover_letter}>
        <textarea id="f-cover_letter" name="cover_letter" maxLength={6000} />
      </Field>
      <Field name="resume" label="Resume" required hint="PDF, DOC or DOCX, up to 5 MB" error={errors.resume}>
        <input id="f-resume" name="resume" type="file" accept={ACCEPT} required />
      </Field>
      <div className={styles.honeypot} aria-hidden>
        <label>
          Website <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <label className={styles.check}>
        <input type="checkbox" name="consent" required />
        <span>
          I agree that my application and resume may be stored and processed for recruitment, including an automated first review that the hiring team checks. Final decisions are always made by people.
        </span>
      </label>
      {errors.consent ? <p className={styles.error} style={{ marginTop: -6 }}>{errors.consent}</p> : null}
      <div className={styles.actions}>
        <button type="submit" className={styles.primary} disabled={busy}>
          {busy ? 'Sending…' : 'Submit application'}
        </button>
      </div>
    </form>
  );
}
