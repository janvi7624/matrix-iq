import { randomBytes } from 'crypto';
import { sqlOrgId } from '../tenant/scoping';
import { findDepartmentById } from '../departmentStore';
import { getAppConfig } from '../appConfigStore';
import { seriesPrefix } from '../numberSeries';
import { select, HiringError, isUniqueViolation, iso, num, str, arr, isId } from './db';
import { jobScopeSql, scopeReplacements, type HiringAccess } from './access';
import {
  EMPLOYMENT_TYPES,
  WORK_MODES,
  JOB_ACTION_TARGET,
  jobActionAllowed,
  type EmploymentType,
  type WorkMode,
  type JobStatus,
  type JobAction
} from './pipeline';

export interface JobRecord {
  id: string;
  job_code: string;
  slug: string;
  title: string;
  department_id: string | null;
  department_name: string;
  employment_type: EmploymentType;
  work_mode: WorkMode;
  location: string;
  summary: string;
  description: string;
  responsibilities: string;
  required_skills: string[];
  preferred_skills: string[];
  min_experience: number;
  max_experience: number | null;
  qualifications: string;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string;
  salary_period: 'year' | 'month' | 'hour';
  salary_visible: boolean;
  vacancies: number;
  deadline: string | null;
  status: JobStatus;
  hiring_manager_id: string | null;
  hiring_manager_name: string;
  published_at: string | null;
  closed_at: string | null;
  created_by_name: string;
  created_at: string;
  updated_at: string;
  /** Aggregates (list/detail reads). */
  applications: number;
  new_applications: number;
  shortlisted: number;
  interviewing: number;
  hired: number;
}

function toJob(r: Record<string, unknown>): JobRecord {
  return {
    id: str(r.id),
    job_code: str(r.job_code),
    slug: str(r.slug),
    title: str(r.title),
    department_id: (r.department_id as string) || null,
    department_name: str(r.department_name),
    employment_type: str(r.employment_type) as EmploymentType,
    work_mode: str(r.work_mode) as WorkMode,
    location: str(r.location),
    summary: str(r.summary),
    description: str(r.description),
    responsibilities: str(r.responsibilities),
    required_skills: arr(r.required_skills),
    preferred_skills: arr(r.preferred_skills),
    min_experience: Number(r.min_experience) || 0,
    max_experience: num(r.max_experience),
    qualifications: str(r.qualifications),
    salary_min: num(r.salary_min),
    salary_max: num(r.salary_max),
    salary_currency: str(r.salary_currency) || 'INR',
    salary_period: (str(r.salary_period) || 'year') as JobRecord['salary_period'],
    salary_visible: Boolean(r.salary_visible),
    vacancies: Number(r.vacancies) || 1,
    deadline: r.deadline ? (r.deadline instanceof Date ? r.deadline.toISOString().slice(0, 10) : String(r.deadline).slice(0, 10)) : null,
    status: str(r.status) as JobStatus,
    hiring_manager_id: (r.hiring_manager_id as string) || null,
    hiring_manager_name: str(r.hiring_manager_name),
    published_at: iso(r.published_at),
    closed_at: iso(r.closed_at),
    created_by_name: str(r.created_by_name),
    created_at: iso(r.created_at) || '',
    updated_at: iso(r.updated_at) || '',
    applications: Number(r.applications) || 0,
    new_applications: Number(r.new_applications) || 0,
    shortlisted: Number(r.shortlisted) || 0,
    interviewing: Number(r.interviewing) || 0,
    hired: Number(r.hired) || 0
  };
}

const JOB_SELECT = `
  SELECT j.*, hm.name AS hiring_manager_name, cb.name AS created_by_name,
         COALESCE(c.applications, 0) AS applications, COALESCE(c.new_applications, 0) AS new_applications,
         COALESCE(c.shortlisted, 0) AS shortlisted, COALESCE(c.interviewing, 0) AS interviewing, COALESCE(c.hired, 0) AS hired
    FROM hiring_jobs j
    LEFT JOIN users hm ON hm.id = j.hiring_manager_id
    LEFT JOIN users cb ON cb.id = j.created_by_id
    LEFT JOIN (
      SELECT job_id,
             count(*) AS applications,
             count(*) FILTER (WHERE stage IN ('received','ai_analysis','hr_review')) AS new_applications,
             count(*) FILTER (WHERE stage = 'shortlisted') AS shortlisted,
             count(*) FILTER (WHERE stage = 'interview') AS interviewing,
             count(*) FILTER (WHERE stage = 'hired') AS hired
        FROM hiring_applications WHERE organization_id = :org AND deleted_at IS NULL GROUP BY job_id
    ) c ON c.job_id = j.id`;

export interface JobListFilter {
  status?: string;
  q?: string;
}

export async function listJobs(access: HiringAccess, filter: JobListFilter = {}): Promise<JobRecord[]> {
  const org = await sqlOrgId('hiring jobs list');
  const status = filter.status && ['draft', 'active', 'paused', 'closed'].includes(filter.status) ? filter.status : '';
  const q = (filter.q || '').trim().slice(0, 100);
  const rows = await select(
    `${JOB_SELECT}
      WHERE j.organization_id = :org AND j.deleted_at IS NULL
        AND (:status = '' OR j.status = :status)
        AND (:q = '' OR j.title ILIKE :like OR j.job_code ILIKE :like OR j.department_name ILIKE :like OR j.location ILIKE :like)
        ${jobScopeSql(access)}
      ORDER BY CASE j.status WHEN 'active' THEN 0 WHEN 'draft' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END, j.updated_at DESC`,
    { org, status, q, like: `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`, ...scopeReplacements(access) }
  );
  return rows.map(toJob);
}

export async function findJob(id: string, access: HiringAccess | null): Promise<JobRecord | null> {
  if (!isId(id)) return null;
  const org = await sqlOrgId('hiring job find');
  const [row] = await select(
    `${JOB_SELECT} WHERE j.organization_id = :org AND j.id = :id AND j.deleted_at IS NULL ${access ? jobScopeSql(access) : ''}`,
    { org, id, ...(access ? scopeReplacements(access) : {}) }
  );
  return row ? toJob(row) : null;
}

/** Light list for dropdowns (filters, add-candidate). */
export async function listJobOptions(access: HiringAccess): Promise<{ id: string; title: string; job_code: string; status: JobStatus }[]> {
  const org = await sqlOrgId('hiring job options');
  const rows = await select<{ id: string; title: string; job_code: string; status: JobStatus }>(
    `SELECT j.id, j.title, j.job_code, j.status FROM hiring_jobs j
      WHERE j.organization_id = :org AND j.deleted_at IS NULL ${jobScopeSql(access)}
      ORDER BY j.status = 'active' DESC, j.title`,
    { org, ...scopeReplacements(access) }
  );
  return rows;
}

/* ------------------------------ write ------------------------------ */

export interface JobInput {
  title: string;
  department_id: string | null;
  employment_type: EmploymentType;
  work_mode: WorkMode;
  location: string;
  summary: string;
  description: string;
  responsibilities: string;
  required_skills: string[];
  preferred_skills: string[];
  min_experience: number;
  max_experience: number | null;
  qualifications: string;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string;
  salary_period: 'year' | 'month' | 'hour';
  salary_visible: boolean;
  vacancies: number;
  deadline: string | null;
  hiring_manager_id: string | null;
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function skillList(v: unknown): string[] {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,\n]/) : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const s = item.replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    out.push(s);
    if (out.length >= 40) break;
  }
  return out;
}

const optionalNumber = (v: unknown, label: string, min = 0, max = 1e12): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new HiringError(`${label} is not a valid number.`);
  return n;
};

/** Validates a job form. Pure — exported for tests. Throws HiringError with a message for the form. */
export function parseJobInput(body: Record<string, unknown>): JobInput {
  const title = text(body.title, 160);
  if (title.length < 2) throw new HiringError('Enter a job title.');
  const employment_type = (EMPLOYMENT_TYPES as readonly string[]).includes(String(body.employment_type)) ? (body.employment_type as EmploymentType) : 'full_time';
  const work_mode = (WORK_MODES as readonly string[]).includes(String(body.work_mode)) ? (body.work_mode as WorkMode) : 'onsite';
  const description = text(body.description, 20000);
  if (description.length < 20) throw new HiringError('Add a job description (at least 20 characters) — the AI matches resumes against it.');
  const min_experience = optionalNumber(body.min_experience, 'Minimum experience', 0, 60) ?? 0;
  const max_experience = optionalNumber(body.max_experience, 'Maximum experience', 0, 60);
  if (max_experience !== null && max_experience < min_experience) throw new HiringError('Maximum experience cannot be less than minimum experience.');
  const salary_min = optionalNumber(body.salary_min, 'Minimum salary');
  const salary_max = optionalNumber(body.salary_max, 'Maximum salary');
  if (salary_min !== null && salary_max !== null && salary_max < salary_min) throw new HiringError('Maximum salary cannot be less than minimum salary.');
  const vacancies = optionalNumber(body.vacancies, 'Vacancies', 1, 1000) ?? 1;
  if (!Number.isInteger(vacancies)) throw new HiringError('Vacancies must be a whole number.');
  const deadlineRaw = text(body.deadline, 10);
  if (deadlineRaw && (!/^\d{4}-\d{2}-\d{2}$/.test(deadlineRaw) || Number.isNaN(new Date(`${deadlineRaw}T00:00:00Z`).getTime()))) throw new HiringError('Enter a valid application deadline.');
  const currency = text(body.salary_currency, 3).toUpperCase();
  const period = ['year', 'month', 'hour'].includes(String(body.salary_period)) ? (body.salary_period as JobInput['salary_period']) : 'year';
  const department_id = isId(body.department_id) ? body.department_id : null;
  const hiring_manager_id = isId(body.hiring_manager_id) ? body.hiring_manager_id : null;
  const required_skills = skillList(body.required_skills);
  if (!required_skills.length) throw new HiringError('List at least one required skill.');
  return {
    title,
    department_id,
    employment_type,
    work_mode,
    location: text(body.location, 160),
    summary: text(body.summary, 400),
    description,
    responsibilities: text(body.responsibilities, 20000),
    required_skills,
    preferred_skills: skillList(body.preferred_skills),
    min_experience,
    max_experience,
    qualifications: text(body.qualifications, 4000),
    salary_min,
    salary_max,
    salary_currency: /^[A-Z]{3}$/.test(currency) ? currency : 'INR',
    salary_period: period,
    salary_visible: body.salary_visible === true,
    vacancies,
    deadline: deadlineRaw || null,
    hiring_manager_id
  };
}

export function slugify(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  return base || 'job';
}

async function departmentName(id: string | null): Promise<string> {
  if (!id) return '';
  const dept = await findDepartmentById(id);
  if (!dept) throw new HiringError('That department no longer exists.');
  return dept.name;
}

async function assertUser(org: string, id: string | null): Promise<void> {
  if (!id) return;
  const rows = await select(`SELECT id FROM users WHERE organization_id = :org AND id = :id AND status = 'active' AND "deletedAt" IS NULL`, { org, id });
  if (!rows.length) throw new HiringError('Choose an active user as the hiring manager.');
}

export async function createJob(input: JobInput, userId: string): Promise<JobRecord> {
  const org = await sqlOrgId('hiring job create');
  const dept = await departmentName(input.department_id);
  await assertUser(org, input.hiring_manager_id);
  const prefix = seriesPrefix(await getAppConfig(), 'jobOpening');
  for (let attempt = 0; attempt < 4; attempt++) {
    const [{ next }] = await select<{ next: number }>('SELECT COALESCE(MAX(job_seq), 0) + 1 AS next FROM hiring_jobs WHERE organization_id = :org', { org });
    const seq = Number(next);
    const slug = `${slugify(input.title)}-${randomBytes(3).toString('hex')}`;
    try {
      const [row] = await select<{ id: string }>(
        `INSERT INTO hiring_jobs (organization_id, job_seq, job_code, slug, title, department_id, department_name, employment_type, work_mode, location, summary,
                                  description, responsibilities, required_skills, preferred_skills, min_experience, max_experience, qualifications,
                                  salary_min, salary_max, salary_currency, salary_period, salary_visible, vacancies, deadline, hiring_manager_id,
                                  created_by_id, updated_by_id)
         VALUES (:org, :seq, :code, :slug, :title, :department_id, :dept, :employment_type, :work_mode, :location, :summary,
                 :description, :responsibilities, :required::jsonb, :preferred::jsonb, :min_experience, :max_experience, :qualifications,
                 :salary_min, :salary_max, :salary_currency, :salary_period, :salary_visible, :vacancies, :deadline, :hiring_manager_id,
                 :userId, :userId)
         RETURNING id`,
        {
          org,
          seq,
          code: `${prefix}${String(seq).padStart(4, '0')}`,
          slug,
          dept,
          userId,
          ...input,
          required: JSON.stringify(input.required_skills),
          preferred: JSON.stringify(input.preferred_skills)
        }
      );
      return (await findJob(row.id, null))!;
    } catch (error) {
      if (isUniqueViolation(error) && attempt < 3) continue;
      throw error;
    }
  }
  throw new HiringError('Could not allocate a job number. Please try again.', 409);
}

export async function updateJob(id: string, input: JobInput, userId: string): Promise<JobRecord | null> {
  if (!isId(id)) return null;
  const org = await sqlOrgId('hiring job update');
  const dept = await departmentName(input.department_id);
  await assertUser(org, input.hiring_manager_id);
  const rows = await select(
    `UPDATE hiring_jobs SET title = :title, department_id = :department_id, department_name = :dept, employment_type = :employment_type, work_mode = :work_mode,
            location = :location, summary = :summary, description = :description, responsibilities = :responsibilities,
            required_skills = :required::jsonb, preferred_skills = :preferred::jsonb, min_experience = :min_experience, max_experience = :max_experience,
            qualifications = :qualifications, salary_min = :salary_min, salary_max = :salary_max, salary_currency = :salary_currency,
            salary_period = :salary_period, salary_visible = :salary_visible, vacancies = :vacancies, deadline = :deadline,
            hiring_manager_id = :hiring_manager_id, updated_by_id = :userId, updated_at = now()
      WHERE organization_id = :org AND id = :id AND deleted_at IS NULL RETURNING id`,
    { org, id, dept, userId, ...input, required: JSON.stringify(input.required_skills), preferred: JSON.stringify(input.preferred_skills) }
  );
  return rows.length ? findJob(id, null) : null;
}

export async function applyJobAction(id: string, action: JobAction, userId: string): Promise<JobRecord | null> {
  const job = await findJob(id, null);
  if (!job) return null;
  if (!jobActionAllowed(action, job.status)) throw new HiringError(`A ${job.status} job cannot be ${action === 'activate' ? 'activated' : `${action}d`}.`, 409);
  const target = JOB_ACTION_TARGET[action];
  if (target === 'active' && job.deadline) {
    const istToday = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    if (job.deadline < istToday) throw new HiringError('The application deadline has passed. Move the deadline before publishing.', 409);
  }
  const org = await sqlOrgId('hiring job action');
  await select(
    `UPDATE hiring_jobs SET status = :target,
            published_at = CASE WHEN :target = 'active' AND published_at IS NULL THEN now() ELSE published_at END,
            closed_at = CASE WHEN :target = 'closed' THEN now() WHEN :target = 'active' THEN NULL ELSE closed_at END,
            updated_by_id = :userId, updated_at = now()
      WHERE organization_id = :org AND id = :id RETURNING id`,
    { org, id, target, userId }
  );
  return findJob(id, null);
}

/** Only a job nobody has applied to may be deleted; otherwise close it. */
export async function deleteJob(id: string): Promise<boolean> {
  const job = await findJob(id, null);
  if (!job) return false;
  if (job.applications > 0) throw new HiringError('This job has applications, so it cannot be deleted. Close it instead.', 409);
  const org = await sqlOrgId('hiring job delete');
  await select('UPDATE hiring_jobs SET deleted_at = now(), updated_at = now() WHERE organization_id = :org AND id = :id RETURNING id', { org, id });
  return true;
}

/* ------------------------------ public ------------------------------ */

/** What a careers page may show — never internal ids, people or counts. */
export interface PublicJob {
  slug: string;
  job_code: string;
  title: string;
  department: string;
  employment_type: EmploymentType;
  work_mode: WorkMode;
  location: string;
  summary: string;
  description: string;
  responsibilities: string;
  required_skills: string[];
  preferred_skills: string[];
  min_experience: number;
  max_experience: number | null;
  qualifications: string;
  salary: { min: number | null; max: number | null; currency: string; period: string } | null;
  vacancies: number;
  deadline: string | null;
  published_at: string | null;
}

export function toPublicJob(job: JobRecord): PublicJob {
  return {
    slug: job.slug,
    job_code: job.job_code,
    title: job.title,
    department: job.department_name,
    employment_type: job.employment_type,
    work_mode: job.work_mode,
    location: job.location,
    summary: job.summary,
    description: job.description,
    responsibilities: job.responsibilities,
    required_skills: job.required_skills,
    preferred_skills: job.preferred_skills,
    min_experience: job.min_experience,
    max_experience: job.max_experience,
    qualifications: job.qualifications,
    salary: job.salary_visible && (job.salary_min !== null || job.salary_max !== null) ? { min: job.salary_min, max: job.salary_max, currency: job.salary_currency, period: job.salary_period } : null,
    vacancies: job.vacancies,
    deadline: job.deadline,
    published_at: job.published_at
  };
}

/** Active jobs still within their deadline (IST). */
export async function listOpenJobs(): Promise<JobRecord[]> {
  const org = await sqlOrgId('hiring public jobs');
  const rows = await select(
    `${JOB_SELECT}
      WHERE j.organization_id = :org AND j.deleted_at IS NULL AND j.status = 'active'
        AND (j.deadline IS NULL OR j.deadline >= (now() AT TIME ZONE 'Asia/Kolkata')::date)
      ORDER BY j.published_at DESC NULLS LAST, j.created_at DESC`,
    { org }
  );
  return rows.map(toJob);
}

export async function findJobBySlug(slug: string): Promise<JobRecord | null> {
  if (!/^[a-z0-9-]{3,120}$/.test(slug)) return null;
  const org = await sqlOrgId('hiring public job');
  const [row] = await select(`${JOB_SELECT} WHERE j.organization_id = :org AND j.slug = :slug AND j.deleted_at IS NULL`, { org, slug });
  return row ? toJob(row) : null;
}
