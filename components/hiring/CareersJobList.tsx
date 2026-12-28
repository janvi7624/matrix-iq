'use client';

import Link from '@/components/ui/AppLink';
import { useMemo, useState } from 'react';
import styles from './careers.module.css';
import type { PublicJob } from '@/lib/hiring/jobStore';
import { EMPLOYMENT_TYPES, EMPLOYMENT_TYPE_LABEL, WORK_MODES, WORK_MODE_LABEL } from '@/lib/hiring/pipeline';
import { experienceLabel, jobMeta } from '@/lib/hiring/publicFormat';

export default function CareersJobList({ jobs }: { jobs: (PublicJob & { apply_url: string })[] }) {
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const [type, setType] = useState('');
  const [mode, setMode] = useState('');
  const departments = useMemo(() => [...new Set(jobs.map((j) => j.department).filter(Boolean))].sort(), [jobs]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return jobs.filter(
      (j) =>
        (!dept || j.department === dept) &&
        (!type || j.employment_type === type) &&
        (!mode || j.work_mode === mode) &&
        (!needle || [j.title, j.location, j.summary, j.department, ...j.required_skills].join(' ').toLowerCase().includes(needle))
    );
  }, [jobs, q, dept, type, mode]);

  if (!jobs.length) {
    return (
      <div className={styles.card}>
        <div className={styles.empty}>There are no open positions right now. Please check back later.</div>
      </div>
    );
  }
  return (
    <>
      <div className={styles.filters} role="search">
        <input type="search" placeholder="Search by role, skill or location" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search jobs" />
        {departments.length > 1 ? (
          <select value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department">
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        ) : null}
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Employment type">
          <option value="">All types</option>
          {EMPLOYMENT_TYPES.map((t) => (
            <option key={t} value={t}>{EMPLOYMENT_TYPE_LABEL[t]}</option>
          ))}
        </select>
        <select value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Work mode">
          <option value="">Any work mode</option>
          {WORK_MODES.map((m) => (
            <option key={m} value={m}>{WORK_MODE_LABEL[m]}</option>
          ))}
        </select>
      </div>
      <p className={styles.muted}>
        {shown.length} open position{shown.length === 1 ? '' : 's'}
      </p>
      <div className={styles.list}>
        {shown.map((job) => (
          <Link key={job.slug} href={`/careers/${job.slug}`} className={styles.job}>
            <p className={styles.jobTitle}>{job.title}</p>
            <div className={styles.meta}>
              {jobMeta(job).map((m) => (
                <span key={m}>{m}</span>
              ))}
              <span>{experienceLabel(job)}</span>
            </div>
            {job.summary ? <p className={styles.summary}>{job.summary}</p> : null}
            {job.required_skills.length ? (
              <div className={styles.chips}>
                {job.required_skills.slice(0, 6).map((s) => (
                  <span key={s} className={styles.chip}>{s}</span>
                ))}
              </div>
            ) : null}
          </Link>
        ))}
        {!shown.length ? <div className={styles.card}><div className={styles.empty}>No positions match your search.</div></div> : null}
      </div>
    </>
  );
}
