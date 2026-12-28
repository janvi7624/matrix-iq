'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ExternalLink, Pencil, Trash2, Users } from 'lucide-react';
import AppShell from '@/components/AppShell';
import PageBackButton from '@/components/ui/PageBackButton';
import rd from '@/components/tmsRecordDetail.module.css';
import StatCard from '@/components/ui/StatCard';
import ErrorState from '@/components/ui/ErrorState';
import CommonButton from '@/components/ui/CommonButton';
import { SkeletonDetail } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import type { HiringAccess } from '@/lib/hiring/access';
import type { JobRecord } from '@/lib/hiring/jobStore';
import { EMPLOYMENT_TYPE_LABEL, WORK_MODE_LABEL, jobActionsFor, type JobAction } from '@/lib/hiring/pipeline';
import HiringNav from './HiringNav';
import JobFormModal from './JobFormModal';
import { CopyField, JOB_ACTION_LABEL, JobStatusPill, careersLink } from './jobUi';
import { useHiringOptions } from './useHiringOptions';
import { errorMessage, formatDate, formatDateTime, hx } from './hiringApi';
import s from './hiring.module.css';

const ACTION_CONFIRM: Record<JobAction, string> = {
  publish: 'Publish this job? Its application link opens and it is listed on the careers page and connected websites.',
  pause: 'Pause this job? It stops accepting applications and leaves the careers page until it is re-opened.',
  activate: 'Re-open this job? It accepts applications again.',
  close: 'Close this job? It stops accepting applications. Candidates already in the pipeline stay where they are.'
};

const ACTION_DONE: Record<JobAction, string> = { publish: 'Job published', pause: 'Job paused', activate: 'Job re-opened', close: 'Job closed' };

export default function HiringJobDetailView({ access, jobId }: { access: HiringAccess; jobId: string }) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [job, setJob] = useState<JobRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const { options } = useHiringOptions();

  const load = useCallback(async () => {
    try {
      const res = await hx<{ job: JobRecord }>(`/api/hr/hiring/jobs/${jobId}`);
      setJob(res.job);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [jobId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- every setState in load() follows an await
    load();
  }, [load]);

  async function act(action: JobAction) {
    if (!job || !(await confirm({ title: `${JOB_ACTION_LABEL[action]} job`, message: ACTION_CONFIRM[action], confirmLabel: JOB_ACTION_LABEL[action], danger: action === 'close' }))) return;
    setBusy(true);
    try {
      setJob((await hx<{ job: JobRecord }>(`/api/hr/hiring/jobs/${job.id}/action`, { method: 'POST', json: { action } })).job);
      toast.success(ACTION_DONE[action]);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!job || !(await confirm({ title: 'Delete job', message: `Delete ${job.title} (${job.job_code})? This cannot be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    try {
      await hx(`/api/hr/hiring/jobs/${job.id}`, { method: 'DELETE' });
      toast.success('Job deleted');
      router.push('/hr/hiring/jobs');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  const candidates = (qs = '') => router.push(`/hr/hiring/candidates?jobId=${jobId}${qs}`);

  return (
    <AppShell title={job ? job.title : 'Job'} subtitle={job ? `${job.job_code}${job.department_name ? ` · ${job.department_name}` : ''}` : 'Loading…'}>
      <HiringNav access={access} />
      {!job ? (
        <div className={rd.topBar}>
          <PageBackButton fallbackRoute="/hr/hiring/jobs" label="Back to jobs" />
        </div>
      ) : null}
      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : !job ? (
        <SkeletonDetail />
      ) : (
        <div className={s.stack}>
          <div className={s.toolbar}>
            <PageBackButton fallbackRoute="/hr/hiring/jobs" label="Back to jobs" />
            <JobStatusPill status={job.status} />
            <span className={s.muted}>
              {job.published_at ? `Published ${formatDateTime(job.published_at)}` : 'Not published yet'}
              {job.closed_at && job.status === 'closed' ? ` · Closed ${formatDateTime(job.closed_at)}` : ''}
            </span>
            <div className={s.grow} />
            <CommonButton variant="outlined" leadingIcon={<Users size={16} />} onClick={() => candidates()}>Candidates</CommonButton>
            {access.canManageJobs ? (
              <>
                {jobActionsFor(job.status).map((a) => (
                  <CommonButton key={a} variant={a === 'publish' || a === 'activate' ? 'primary' : a === 'close' ? 'destructive' : 'outlined'} disabled={busy} onClick={() => act(a)}>
                    {JOB_ACTION_LABEL[a]}
                  </CommonButton>
                ))}
                <CommonButton variant="outlined" leadingIcon={<Pencil size={16} />} disabled={!options} onClick={() => setEditing(true)}>Edit</CommonButton>
                {job.applications === 0 ? <CommonButton variant="ghost" leadingIcon={<Trash2 size={16} />} onClick={remove} aria-label="Delete job">Delete</CommonButton> : null}
              </>
            ) : null}
          </div>

          <section className={s.card}>
            <div className={s.cardHead}>
              <div>
                <h2 className={s.cardTitle}>Application link</h2>
                <p className={s.cardSub}>
                  {job.status === 'active' ? 'Share this unique link anywhere — email, social media, job boards. Applications land in this job.' : 'The link opens for applications once the job is published (active).'}
                </p>
              </div>
              {job.status !== 'draft' ? (
                <CommonButton variant="ghost" size="sm" href={`/careers/${job.slug}`} native target="_blank" rel="noopener" leadingIcon={<ExternalLink size={14} />}>Open</CommonButton>
              ) : null}
            </div>
            <CopyField label="Application link" value={careersLink(job.slug)} />
          </section>

          <div className={s.stats}>
            <StatCard label="Applications" value={job.applications} sub={`${job.new_applications} awaiting review`} onClick={() => candidates()} />
            <StatCard label="Awaiting review" value={job.new_applications} tone="warning" onClick={() => candidates('&stage=hr_review')} />
            <StatCard label="Shortlisted" value={job.shortlisted} tone="info" onClick={() => candidates('&stage=shortlisted')} />
            <StatCard label="Interviewing" value={job.interviewing} tone="accent" onClick={() => candidates('&stage=interview')} />
            <StatCard label="Hired" value={`${job.hired} / ${job.vacancies}`} tone="success" onClick={() => candidates('&stage=hired')} />
          </div>

          <div className={s.split}>
            <div className={s.stack}>
              {job.summary ? (
                <section className={s.card}>
                  <p className={s.prose}>{job.summary}</p>
                </section>
              ) : null}
              <section className={s.card}>
                <h2 className={s.cardTitle} style={{ marginBottom: 8 }}>Description</h2>
                <p className={s.prose}>{job.description}</p>
              </section>
              {job.responsibilities ? (
                <section className={s.card}>
                  <h2 className={s.cardTitle} style={{ marginBottom: 8 }}>Responsibilities</h2>
                  <p className={s.prose}>{job.responsibilities}</p>
                </section>
              ) : null}
              {job.qualifications ? (
                <section className={s.card}>
                  <h2 className={s.cardTitle} style={{ marginBottom: 8 }}>Qualifications</h2>
                  <p className={s.prose}>{job.qualifications}</p>
                </section>
              ) : null}
            </div>
            <section className={s.card}>
              <dl className={s.kv}>
                <dt>Type</dt>
                <dd>{EMPLOYMENT_TYPE_LABEL[job.employment_type]}</dd>
                <dt>Work mode</dt>
                <dd>{WORK_MODE_LABEL[job.work_mode]}</dd>
                <dt>Location</dt>
                <dd>{job.location || '—'}</dd>
                <dt>Experience</dt>
                <dd>{job.max_experience !== null ? `${job.min_experience}–${job.max_experience} years` : `${job.min_experience}+ years`}</dd>
                <dt>Openings</dt>
                <dd>{job.vacancies}</dd>
                <dt>Salary</dt>
                <dd>
                  {job.salary_min !== null || job.salary_max !== null ? `${job.salary_currency} ${job.salary_min ?? '…'} – ${job.salary_max ?? '…'} / ${job.salary_period}` : '—'}
                  {job.salary_min !== null || job.salary_max !== null ? <div className={s.muted}>{job.salary_visible ? 'Shown on careers page' : 'Hidden from candidates'}</div> : null}
                </dd>
                <dt>Deadline</dt>
                <dd>{formatDate(job.deadline)}</dd>
                <dt>Hiring manager</dt>
                <dd>{job.hiring_manager_name || '—'}</dd>
                <dt>Created by</dt>
                <dd>{job.created_by_name || '—'} · {formatDate(job.created_at)}</dd>
              </dl>
              <h3 className={s.cardTitle} style={{ margin: '16px 0 8px' }}>Required skills</h3>
              <div className={s.chips}>{job.required_skills.map((k) => <span key={k} className={s.chip}>{k}</span>)}</div>
              {job.preferred_skills.length ? (
                <>
                  <h3 className={s.cardTitle} style={{ margin: '16px 0 8px' }}>Preferred skills</h3>
                  <div className={s.chips}>{job.preferred_skills.map((k) => <span key={k} className={s.chip}>{k}</span>)}</div>
                </>
              ) : null}
            </section>
          </div>
        </div>
      )}
      {editing && job && options ? (
        <JobFormModal
          job={job}
          options={options}
          onClose={() => setEditing(false)}
          onSaved={(j) => {
            setEditing(false);
            setJob(j);
            toast.success('Job saved');
          }}
        />
      ) : null}
    </AppShell>
  );
}
