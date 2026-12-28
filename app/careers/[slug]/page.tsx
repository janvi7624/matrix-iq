import type { Metadata } from 'next';
import Link from '@/components/ui/AppLink';
import styles from '@/components/hiring/careers.module.css';
import CareersApplyForm from '@/components/hiring/CareersApplyForm';
import { inHostOrgForPage } from '@/lib/hiring/publicCareers';
import { findJobBySlug, toPublicJob } from '@/lib/hiring/jobStore';
import { getHiringSettings } from '@/lib/hiring/settingsStore';
import { jobAcceptsApplications } from '@/lib/hiring/pipeline';
import { HiringNotReadyError } from '@/lib/hiring/db';
import { safeCurrentOrgBranding } from '@/lib/safeOrgBranding';
import { deadlineLabel, experienceLabel, jobMeta, salaryLabel } from '@/lib/hiring/publicFormat';

// PUBLIC — see proxy.ts. One job and its application form. The unique
// application link HR shares for a job is this page's address; a website
// connector's links add ?src=<connector id> so the application is credited
// to that website.
export const dynamic = 'force-dynamic';

async function load(slug: string) {
  try {
    return await inHostOrgForPage(async () => {
      const [job, settings, branding] = await Promise.all([findJobBySlug(slug), getHiringSettings(), safeCurrentOrgBranding()]);
      if (!job || job.status === 'draft' || !settings.careersEnabled) return null;
      return { job: toPublicJob(job), accepting: jobAcceptsApplications(job), company: branding?.displayName || '', brand: branding?.primaryColor || '#111827' };
    });
  } catch (error) {
    if (error instanceof HiringNotReadyError) return null;
    throw error;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const data = await load(slug).catch(() => null);
  if (!data) return { title: 'Job not found', robots: { index: false, follow: false } };
  return { title: data.company ? `${data.job.title} — ${data.company}` : data.job.title, description: data.job.summary || undefined };
}

export default async function CareersJobPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ src?: string }> }) {
  const [{ slug }, { src }] = await Promise.all([params, searchParams]);
  const data = await load(slug);
  if (!data) {
    return (
      <main className={styles.page}>
        <div className={styles.wrap}>
          <Link className={styles.back} href="/careers">← All open positions</Link>
          <div className={styles.card}><div className={styles.empty}>This job is not available.</div></div>
        </div>
      </main>
    );
  }
  const { job, accepting } = data;
  const salary = salaryLabel(job.salary);
  const deadline = deadlineLabel(job.deadline);
  return (
    <main className={styles.page} style={{ ['--careers-brand' as string]: data.brand }}>
      <div className={styles.wrap}>
        <Link className={styles.back} href="/careers">← All open positions</Link>
        <header className={styles.card}>
          <h1 style={{ fontSize: 24, margin: '0 0 6px' }}>{job.title}</h1>
          <div className={styles.meta}>
            {jobMeta(job).map((m) => (
              <span key={m}>{m}</span>
            ))}
          </div>
          <div className={styles.facts} style={{ marginTop: 16 }}>
            <div className={styles.fact}>Experience<strong>{experienceLabel(job)}</strong></div>
            {salary ? <div className={styles.fact}>Salary<strong>{salary}</strong></div> : null}
            <div className={styles.fact}>Openings<strong>{job.vacancies}</strong></div>
            {deadline ? <div className={styles.fact}>Apply by<strong>{deadline}</strong></div> : null}
            <div className={styles.fact}>Job code<strong>{job.job_code}</strong></div>
          </div>
          {accepting ? (
            <div className={styles.actions} style={{ marginTop: 16, justifyContent: 'flex-start' }}>
              <a className={styles.primary} href="#apply">Apply now</a>
            </div>
          ) : null}
        </header>
        {job.summary ? <section className={styles.card}><p className={styles.prose}>{job.summary}</p></section> : null}
        <section className={styles.card}>
          <h2>About the role</h2>
          <p className={styles.prose}>{job.description}</p>
        </section>
        {job.responsibilities ? (
          <section className={styles.card}>
            <h2>Responsibilities</h2>
            <p className={styles.prose}>{job.responsibilities}</p>
          </section>
        ) : null}
        <section className={styles.card}>
          <h2>What we are looking for</h2>
          {job.required_skills.length ? (
            <>
              <p className={styles.muted}>Required skills</p>
              <div className={styles.chips} style={{ marginBottom: 12 }}>
                {job.required_skills.map((s) => <span key={s} className={styles.chip}>{s}</span>)}
              </div>
            </>
          ) : null}
          {job.preferred_skills.length ? (
            <>
              <p className={styles.muted}>Nice to have</p>
              <div className={styles.chips} style={{ marginBottom: 12 }}>
                {job.preferred_skills.map((s) => <span key={s} className={styles.chip}>{s}</span>)}
              </div>
            </>
          ) : null}
          {job.qualifications ? <p className={styles.prose}>{job.qualifications}</p> : null}
        </section>
        <section className={styles.card} id="apply">
          <h2>Apply for this position</h2>
          {accepting ? (
            <CareersApplyForm slug={job.slug} source={typeof src === 'string' ? src : ''} />
          ) : (
            <div className={styles.empty}>This position is no longer accepting applications.</div>
          )}
        </section>
        {data.company ? <p className={styles.footer}>{data.company}</p> : null}
      </div>
    </main>
  );
}
