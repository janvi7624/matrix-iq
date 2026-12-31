import { EMPLOYMENT_TYPE_LABEL, WORK_MODE_LABEL } from './pipeline';
import type { PublicJob } from './jobStore';

// Display helpers for the public careers pages (client-safe).

/** The text next to the consent box on the application form. Obedien records exactly this (docs/obedien.md). */
export const APPLICATION_CONSENT_TEXT =
  'I agree that my application and resume may be stored and processed for recruitment, including an automated first review that the hiring team checks. Final decisions are always made by people.';

export function experienceLabel(job: Pick<PublicJob, 'min_experience' | 'max_experience'>): string {
  const { min_experience: min, max_experience: max } = job;
  if (max !== null && max !== undefined) return min > 0 ? `${min}–${max} years` : `Up to ${max} years`;
  return min > 0 ? `${min}+ years` : 'Freshers welcome';
}

export function salaryLabel(salary: PublicJob['salary']): string | null {
  if (!salary) return null;
  const fmt = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n);
  const period = salary.period === 'month' ? 'per month' : salary.period === 'hour' ? 'per hour' : 'per year';
  const range = salary.min !== null && salary.max !== null ? `${fmt(salary.min)} – ${fmt(salary.max)}` : salary.min !== null ? `From ${fmt(salary.min)}` : `Up to ${fmt(salary.max ?? 0)}`;
  return `${salary.currency} ${range} ${period}`;
}

export function jobMeta(job: Pick<PublicJob, 'department' | 'employment_type' | 'work_mode' | 'location'>): string[] {
  return [job.department, EMPLOYMENT_TYPE_LABEL[job.employment_type], WORK_MODE_LABEL[job.work_mode], job.location].filter((s): s is string => Boolean(s));
}

export function deadlineLabel(deadline: string | null): string | null {
  if (!deadline) return null;
  const d = new Date(`${deadline}T00:00:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}
