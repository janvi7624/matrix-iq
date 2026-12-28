import { randomUUID } from 'crypto';
import type { Transaction } from 'sequelize';
import { sqlOrgId } from '../tenant/scoping';
import { putHiringFile } from '../fileStorage';
import { select, inTransaction, HiringError, isUniqueViolation, iso, num, str, arr, isId } from './db';
import { applicationScopeSql, scopeReplacements, type HiringAccess } from './access';
import { checkResume, type ResumeKind } from './resumeText';
import {
  canTransition,
  isStage,
  isBand,
  DECISION_STAGES,
  STAGE_LABEL,
  BAND_LABEL,
  SOURCES,
  type Stage,
  type Band,
  type ApplicationSource
} from './pipeline';
import type { JobRecord } from './jobStore';

/* ------------------------------ shared helpers ------------------------------ */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const multiline = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '');

export async function logActivity(
  org: string,
  applicationId: string,
  kind: string,
  title: string,
  detail: string,
  actorId: string | null,
  t?: Transaction
): Promise<void> {
  await select(
    `INSERT INTO hiring_activities (organization_id, application_id, kind, title, detail, actor_id)
     VALUES (:org, :applicationId, :kind, :title, :detail, :actorId) RETURNING id`,
    { org, applicationId, kind, title: title.slice(0, 200), detail: detail.slice(0, 4000), actorId },
    t
  );
}

export async function recordStage(org: string, applicationId: string, from: string, to: Stage, note: string, actorId: string | null, t?: Transaction): Promise<void> {
  await select(
    `INSERT INTO hiring_stage_history (organization_id, application_id, from_stage, to_stage, note, changed_by_id)
     VALUES (:org, :applicationId, :from, :to, :note, :actorId) RETURNING id`,
    { org, applicationId, from, to, note: note.slice(0, 4000), actorId },
    t
  );
}

/* ------------------------------ intake ------------------------------ */

export interface ApplicantInput {
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  location: string;
  current_company: string;
  current_title: string;
  total_experience: number | null;
  skills: string[];
  highest_qualification: string;
  qualifications_detail: string;
  experience_summary: string;
  linkedin_url: string;
  portfolio_url: string;
  cover_letter: string;
  expected_salary: string;
  notice_period: string;
  consent: boolean;
}

function url(v: unknown): string {
  const s = clean(v, 300);
  if (!s) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch {
    return '';
  }
}

/**
 * Validates an application form (public or HR-entered). Pure — exported for
 * tests. Returns field errors keyed by field name, so the form can show them.
 */
export function parseApplicant(body: Record<string, unknown>, opts: { requireConsent: boolean }): { input: ApplicantInput } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const first_name = clean(body.first_name, 80);
  const last_name = clean(body.last_name, 80);
  const email = clean(body.email, 160).toLowerCase();
  const phoneRaw = clean(body.phone, 30);
  const phoneDigits = phoneRaw.replace(/\D/g, '');
  if (first_name.length < 1) errors.first_name = 'Enter your first name.';
  if (!EMAIL_RE.test(email)) errors.email = 'Enter a valid email address.';
  if (phoneDigits.length < 8 || phoneDigits.length > 15) errors.phone = 'Enter a valid phone number.';
  const expRaw = body.total_experience;
  let total_experience: number | null = null;
  if (expRaw !== undefined && expRaw !== null && expRaw !== '') {
    const n = Number(expRaw);
    if (!Number.isFinite(n) || n < 0 || n > 60) errors.total_experience = 'Enter your total experience in years (0–60).';
    else total_experience = Math.round(n * 10) / 10;
  }
  const skillsRaw = Array.isArray(body.skills) ? body.skills : typeof body.skills === 'string' ? body.skills.split(/[,\n]/) : [];
  const skills = [...new Set(skillsRaw.filter((s): s is string => typeof s === 'string').map((s) => s.trim().slice(0, 60)).filter(Boolean))].slice(0, 40);
  if (opts.requireConsent && body.consent !== true && body.consent !== 'true' && body.consent !== 'on') errors.consent = 'Please agree so we can process your application.';
  if (Object.keys(errors).length) return { errors };
  return {
    input: {
      first_name,
      last_name,
      email,
      phone: phoneRaw,
      location: clean(body.location, 160),
      current_company: clean(body.current_company, 160),
      current_title: clean(body.current_title, 160),
      total_experience,
      skills,
      highest_qualification: clean(body.highest_qualification, 200),
      qualifications_detail: multiline(body.qualifications, 2000),
      experience_summary: multiline(body.experience_summary, 4000),
      linkedin_url: url(body.linkedin_url),
      portfolio_url: url(body.portfolio_url),
      cover_letter: multiline(body.cover_letter, 6000),
      expected_salary: clean(body.expected_salary, 60),
      notice_period: clean(body.notice_period, 60),
      consent: body.consent === true || body.consent === 'true' || body.consent === 'on'
    }
  };
}

export interface CreateApplicationInput {
  job: JobRecord;
  applicant: ApplicantInput;
  resume: { name: string; bytes: Buffer };
  source: ApplicationSource;
  connectorId: string | null;
  ipHash: string | null;
  createdById: string | null;
}

export interface CreatedApplication {
  id: string;
  candidateId: string;
  resumeKind: ResumeKind;
}

/**
 * Stores one application: candidate (deduplicated by email), the resume file
 * (private hiring/ folder), the application row, its first stage and its
 * first activity. The text extraction and AI analysis happen afterwards
 * (lib/hiring/analysis.ts processApplication).
 *
 * Duplicate rule: one live application per person per job — a second
 * submission is refused with 409. A withdrawn application does not block
 * applying again. The partial unique index hiring_applications_once_uq is
 * the real guard; the read before it only gives the friendlier message.
 */
export async function createApplication(input: CreateApplicationInput): Promise<CreatedApplication> {
  const checked = checkResume(input.resume.name, input.resume.bytes);
  if (typeof checked === 'string') throw new HiringError(checked);
  const org = await sqlOrgId('hiring application create');
  const a = input.applicant;

  const [existing] = await select<{ id: string }>(
    `SELECT ap.id FROM hiring_applications ap JOIN hiring_candidates c ON c.id = ap.candidate_id AND c.organization_id = ap.organization_id
      WHERE ap.organization_id = :org AND ap.job_id = :jobId AND lower(c.email) = :email AND c.deleted_at IS NULL
        AND ap.deleted_at IS NULL AND ap.stage <> 'withdrawn' LIMIT 1`,
    { org, jobId: input.job.id, email: a.email }
  );
  if (existing) throw new HiringError('An application with this email address has already been received for this position.', 409);

  const applicationId = randomUUID();
  const file = new File([new Uint8Array(input.resume.bytes)], checked.safeName, { type: checked.contentType });
  const stored = await putHiringFile(`resumes/${applicationId}/${checked.safeName}`, file, input.createdById || '');

  const answers = {
    experience_summary: a.experience_summary,
    skills: a.skills,
    total_experience: a.total_experience,
    highest_qualification: a.highest_qualification,
    qualifications: a.qualifications_detail,
    current_title: a.current_title,
    current_company: a.current_company
  };

  try {
    return await inTransaction(async (t) => {
      const [candidate] = await select<{ id: string }>(
        `INSERT INTO hiring_candidates (organization_id, first_name, last_name, email, phone, location, current_company, current_title,
                                        total_experience, skills, highest_qualification, linkedin_url, portfolio_url)
         VALUES (:org, :first_name, :last_name, :email, :phone, :location, :current_company, :current_title,
                 :total_experience, :skills::jsonb, :highest_qualification, :linkedin_url, :portfolio_url)
         ON CONFLICT (organization_id, lower(email)) WHERE deleted_at IS NULL DO UPDATE SET
           first_name = EXCLUDED.first_name,
           last_name = EXCLUDED.last_name,
           phone = COALESCE(NULLIF(EXCLUDED.phone, ''), hiring_candidates.phone),
           location = COALESCE(NULLIF(EXCLUDED.location, ''), hiring_candidates.location),
           current_company = COALESCE(NULLIF(EXCLUDED.current_company, ''), hiring_candidates.current_company),
           current_title = COALESCE(NULLIF(EXCLUDED.current_title, ''), hiring_candidates.current_title),
           total_experience = COALESCE(EXCLUDED.total_experience, hiring_candidates.total_experience),
           skills = CASE WHEN jsonb_array_length(EXCLUDED.skills) > 0 THEN EXCLUDED.skills ELSE hiring_candidates.skills END,
           highest_qualification = COALESCE(NULLIF(EXCLUDED.highest_qualification, ''), hiring_candidates.highest_qualification),
           linkedin_url = COALESCE(NULLIF(EXCLUDED.linkedin_url, ''), hiring_candidates.linkedin_url),
           portfolio_url = COALESCE(NULLIF(EXCLUDED.portfolio_url, ''), hiring_candidates.portfolio_url),
           updated_at = now()
         RETURNING id`,
        { org, ...a, skills: JSON.stringify(a.skills) },
        t
      );

      await select(
        `INSERT INTO hiring_applications (id, organization_id, job_id, candidate_id, source, connector_id, stage, resume_path, resume_name, resume_mime,
                                          resume_size, cover_letter, expected_salary, notice_period, answers, consent, ip_hash, created_by_id)
         VALUES (:id, :org, :jobId, :candidateId, :source, :connectorId, 'received', :path, :resumeName, :mime,
                 :size, :cover, :salary, :notice, :answers::jsonb, :consent, :ipHash, :createdById) RETURNING id`,
        {
          id: applicationId,
          org,
          jobId: input.job.id,
          candidateId: candidate.id,
          source: (SOURCES as readonly string[]).includes(input.source) ? input.source : 'other',
          connectorId: input.connectorId,
          path: stored.pathname,
          resumeName: input.resume.name.slice(0, 200),
          mime: checked.contentType,
          size: input.resume.bytes.length,
          cover: a.cover_letter,
          salary: a.expected_salary,
          notice: a.notice_period,
          answers: JSON.stringify(answers),
          consent: a.consent,
          ipHash: input.ipHash,
          createdById: input.createdById
        },
        t
      );
      await recordStage(org, applicationId, '', 'received', '', input.createdById, t);
      await logActivity(
        org,
        applicationId,
        'applied',
        input.createdById ? 'Application added by HR' : 'Application received',
        `Applied for ${input.job.title} (${input.job.job_code})`,
        input.createdById,
        t
      );
      return { id: applicationId, candidateId: candidate.id, resumeKind: checked.kind };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new HiringError('An application with this email address has already been received for this position.', 409);
    throw error;
  }
}

/* ------------------------------ list ------------------------------ */

export interface ApplicationListRow {
  id: string;
  candidate_id: string;
  candidate_name: string;
  email: string;
  phone: string;
  location: string;
  current_title: string;
  total_experience: number | null;
  job_id: string;
  job_title: string;
  job_code: string;
  department: string;
  source: ApplicationSource;
  stage: Stage;
  ai_status: string;
  ai_score: number | null;
  ai_band: Band | null;
  hr_recommendation: Band | '';
  applied_at: string;
  stage_changed_at: string;
}

export interface ApplicationListQuery {
  q?: string;
  jobId?: string;
  stage?: string;
  band?: string;
  source?: string;
  aiStatus?: string;
  from?: string;
  to?: string;
  sort?: 'applied_desc' | 'applied_asc' | 'score_desc' | 'score_asc' | 'name_asc' | 'stage';
  page?: number;
  pageSize?: number;
}

export interface ApplicationListResult {
  rows: ApplicationListRow[];
  total: number;
  page: number;
  pageSize: number;
}

const SORTS: Record<string, string> = {
  applied_desc: 'a.applied_at DESC',
  applied_asc: 'a.applied_at ASC',
  score_desc: 'a.ai_score DESC NULLS LAST, a.applied_at DESC',
  score_asc: 'a.ai_score ASC NULLS LAST, a.applied_at DESC',
  name_asc: 'lower(c.first_name || \' \' || c.last_name) ASC',
  stage: `array_position(ARRAY['received','ai_analysis','hr_review','shortlisted','interview','selected','hired','on_hold','rejected','withdrawn']::varchar[], a.stage), a.applied_at DESC`
};

function toListRow(r: Record<string, unknown>): ApplicationListRow {
  return {
    id: str(r.id),
    candidate_id: str(r.candidate_id),
    candidate_name: `${str(r.first_name)} ${str(r.last_name)}`.trim(),
    email: str(r.email),
    phone: str(r.phone),
    location: str(r.location),
    current_title: str(r.current_title),
    total_experience: num(r.total_experience),
    job_id: str(r.job_id),
    job_title: str(r.job_title),
    job_code: str(r.job_code),
    department: str(r.department_name),
    source: str(r.source) as ApplicationSource,
    stage: str(r.stage) as Stage,
    ai_status: str(r.ai_status),
    ai_score: num(r.ai_score),
    ai_band: (r.ai_band as Band) || null,
    hr_recommendation: (str(r.hr_recommendation) as Band | '') || '',
    applied_at: iso(r.applied_at) || '',
    stage_changed_at: iso(r.stage_changed_at) || ''
  };
}

function dateOnly(v: string | undefined): string {
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
}

export async function listApplications(access: HiringAccess, query: ApplicationListQuery = {}): Promise<ApplicationListResult> {
  const org = await sqlOrgId('hiring applications list');
  const q = (query.q || '').trim().slice(0, 100);
  const pageSize = Math.min(Math.max(Number(query.pageSize) || 25, 5), 200);
  const page = Math.max(Number(query.page) || 1, 1);
  const stage = query.stage === 'open' ? 'open' : isStage(query.stage) ? query.stage : '';
  const band = query.band === 'unscored' ? 'unscored' : isBand(query.band) ? query.band : '';
  const source = (SOURCES as readonly string[]).includes(query.source || '') ? (query.source as string) : '';
  const aiStatus = ['pending', 'processing', 'completed', 'failed', 'skipped'].includes(query.aiStatus || '') ? (query.aiStatus as string) : '';
  const jobId = isId(query.jobId) ? query.jobId : '';
  const from = dateOnly(query.from);
  const to = dateOnly(query.to);
  const order = SORTS[query.sort || 'applied_desc'] || SORTS.applied_desc;
  const replacements = {
    org,
    q,
    like: `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`,
    stage,
    band,
    source,
    aiStatus,
    jobId,
    from,
    to,
    limit: pageSize,
    offset: (page - 1) * pageSize,
    ...scopeReplacements(access)
  };
  const where = `
      WHERE a.organization_id = :org AND a.deleted_at IS NULL
        AND (:q = '' OR (c.first_name || ' ' || c.last_name) ILIKE :like OR c.email ILIKE :like OR c.phone ILIKE :like OR j.title ILIKE :like OR c.current_title ILIKE :like)
        AND (:jobId = '' OR a.job_id::text = :jobId)
        AND (:stage = '' OR (:stage = 'open' AND a.stage NOT IN ('hired','rejected','withdrawn')) OR a.stage = :stage)
        AND (:band = '' OR (:band = 'unscored' AND COALESCE(NULLIF(a.hr_recommendation, ''), a.ai_band) IS NULL) OR COALESCE(NULLIF(a.hr_recommendation, ''), a.ai_band) = :band)
        AND (:source = '' OR a.source = :source)
        AND (:aiStatus = '' OR a.ai_status = :aiStatus)
        ${from ? "AND a.applied_at >= (:from || 'T00:00:00+05:30')::timestamptz" : ''}
        ${to ? "AND a.applied_at < ((:to || 'T00:00:00+05:30')::timestamptz + interval '1 day')" : ''}
        ${applicationScopeSql(access)}`;
  const rows = await select(
    `SELECT a.id, a.candidate_id, a.job_id, a.source, a.stage, a.ai_status, a.ai_score, a.ai_band, a.hr_recommendation, a.applied_at, a.stage_changed_at,
            c.first_name, c.last_name, c.email, c.phone, c.location, c.current_title, c.total_experience,
            j.title AS job_title, j.job_code, j.department_name
       FROM hiring_applications a
       JOIN hiring_candidates c ON c.id = a.candidate_id AND c.organization_id = a.organization_id
       JOIN hiring_jobs j ON j.id = a.job_id AND j.organization_id = a.organization_id
       ${where}
      ORDER BY ${order}
      LIMIT :limit OFFSET :offset`,
    replacements
  );
  const [{ total }] = await select<{ total: number }>(
    `SELECT count(*)::int AS total
       FROM hiring_applications a
       JOIN hiring_candidates c ON c.id = a.candidate_id AND c.organization_id = a.organization_id
       JOIN hiring_jobs j ON j.id = a.job_id AND j.organization_id = a.organization_id
       ${where}`,
    replacements
  );
  return { rows: rows.map(toListRow), total: Number(total) || 0, page, pageSize };
}

/* ------------------------------ detail ------------------------------ */

export interface AnalysisRecord {
  id: string;
  overall_score: number;
  skills_score: number;
  experience_score: number;
  qualification_score: number;
  band: Band;
  scoring: { thresholds?: { strong: number; potential: number }; weights?: { skills: number; experience: number; qualification: number } };
  matched_skills: string[];
  missing_skills: string[];
  strengths: string[];
  experience_gaps: string[];
  concerns: string[];
  summary: string;
  recommendation: string;
  provider: string;
  model: string;
  prompt_version: string;
  created_at: string;
}

export interface ApplicationDetail {
  id: string;
  stage: Stage;
  stage_changed_at: string;
  source: ApplicationSource;
  connector_name: string;
  applied_at: string;
  cover_letter: string;
  expected_salary: string;
  notice_period: string;
  answers: Record<string, unknown>;
  resume_name: string;
  resume_mime: string;
  resume_size: number;
  resume_text: string;
  ai_status: string;
  ai_error: string;
  ai_score: number | null;
  ai_band: Band | null;
  hr_recommendation: Band | '';
  hr_override_reason: string;
  hr_override_by_name: string;
  hr_override_at: string | null;
  decided_by_name: string;
  decided_at: string | null;
  candidate: {
    id: string;
    first_name: string;
    last_name: string;
    name: string;
    email: string;
    phone: string;
    location: string;
    current_company: string;
    current_title: string;
    total_experience: number | null;
    skills: string[];
    highest_qualification: string;
    linkedin_url: string;
    portfolio_url: string;
  };
  job: {
    id: string;
    title: string;
    job_code: string;
    department: string;
    status: string;
    required_skills: string[];
    hiring_manager_id: string | null;
  };
  analysis: AnalysisRecord | null;
  analysis_history: { id: string; overall_score: number; band: Band; created_at: string; provider: string; model: string }[];
  history: { id: string; from_stage: string; to_stage: Stage; note: string; by: string; at: string }[];
  notes: { id: string; body: string; author_id: string | null; author: string; at: string }[];
  activities: { id: string; kind: string; title: string; detail: string; by: string; at: string }[];
  emails: { id: string; kind: string; to_email: string; subject: string; status: string; error: string; by: string; at: string }[];
  other_applications: { id: string; job_title: string; job_code: string; stage: Stage; ai_score: number | null; applied_at: string }[];
}

function toAnalysis(r: Record<string, unknown>): AnalysisRecord {
  return {
    id: str(r.id),
    overall_score: Number(r.overall_score),
    skills_score: Number(r.skills_score),
    experience_score: Number(r.experience_score),
    qualification_score: Number(r.qualification_score),
    band: str(r.band) as Band,
    scoring: (r.scoring && typeof r.scoring === 'object' ? r.scoring : {}) as AnalysisRecord['scoring'],
    matched_skills: arr(r.matched_skills),
    missing_skills: arr(r.missing_skills),
    strengths: arr(r.strengths),
    experience_gaps: arr(r.experience_gaps),
    concerns: arr(r.concerns),
    summary: str(r.summary),
    recommendation: str(r.recommendation),
    provider: str(r.provider),
    model: str(r.model),
    prompt_version: str(r.prompt_version),
    created_at: iso(r.created_at) || ''
  };
}

/** The application if this viewer may see it — the one check every per-application route makes. */
export async function findVisibleApplication(id: string, access: HiringAccess): Promise<{ id: string; stage: Stage; job_id: string; candidate_id: string; resume_path: string; resume_name: string; resume_mime: string } | null> {
  if (!isId(id)) return null;
  const org = await sqlOrgId('hiring application visible');
  const [row] = await select<{ id: string; stage: Stage; job_id: string; candidate_id: string; resume_path: string; resume_name: string; resume_mime: string }>(
    `SELECT a.id, a.stage, a.job_id, a.candidate_id, a.resume_path, a.resume_name, a.resume_mime
       FROM hiring_applications a JOIN hiring_jobs j ON j.id = a.job_id AND j.organization_id = a.organization_id
      WHERE a.organization_id = :org AND a.id = :id AND a.deleted_at IS NULL ${applicationScopeSql(access)}`,
    { org, id, ...scopeReplacements(access) }
  );
  return row ?? null;
}

export async function getApplicationDetail(id: string, access: HiringAccess): Promise<ApplicationDetail | null> {
  const visible = await findVisibleApplication(id, access);
  if (!visible) return null;
  const org = await sqlOrgId('hiring application detail');
  const [r] = await select(
    `SELECT a.*, c.first_name, c.last_name, c.email, c.phone, c.location, c.current_company, c.current_title, c.total_experience, c.skills,
            c.highest_qualification, c.linkedin_url, c.portfolio_url,
            j.title AS job_title, j.job_code, j.department_name, j.status AS job_status, j.required_skills, j.hiring_manager_id,
            hc.name AS connector_name, ob.name AS override_by_name, db.name AS decided_by_name
       FROM hiring_applications a
       JOIN hiring_candidates c ON c.id = a.candidate_id AND c.organization_id = a.organization_id
       JOIN hiring_jobs j ON j.id = a.job_id AND j.organization_id = a.organization_id
       LEFT JOIN hiring_connectors hc ON hc.id = a.connector_id AND hc.organization_id = a.organization_id
       LEFT JOIN users ob ON ob.id = a.hr_override_by_id
       LEFT JOIN users db ON db.id = a.decided_by_id
      WHERE a.organization_id = :org AND a.id = :id`,
    { org, id }
  );
  if (!r) return null;

  const [analysisRows, history, notes, activities, emails, others] = await Promise.all([
    select('SELECT * FROM hiring_analyses WHERE organization_id = :org AND application_id = :id ORDER BY created_at DESC LIMIT 20', { org, id }),
    select(
      `SELECT h.id, h.from_stage, h.to_stage, h.note, h.created_at, u.name AS by_name
         FROM hiring_stage_history h LEFT JOIN users u ON u.id = h.changed_by_id
        WHERE h.organization_id = :org AND h.application_id = :id ORDER BY h.created_at DESC`,
      { org, id }
    ),
    select(
      `SELECT n.id, n.body, n.author_id, n.created_at, u.name AS author_name
         FROM hiring_notes n LEFT JOIN users u ON u.id = n.author_id
        WHERE n.organization_id = :org AND n.application_id = :id AND n.deleted_at IS NULL ORDER BY n.created_at DESC`,
      { org, id }
    ),
    select(
      `SELECT ac.id, ac.kind, ac.title, ac.detail, ac.created_at, u.name AS by_name
         FROM hiring_activities ac LEFT JOIN users u ON u.id = ac.actor_id
        WHERE ac.organization_id = :org AND ac.application_id = :id ORDER BY ac.created_at DESC LIMIT 200`,
      { org, id }
    ),
    select(
      `SELECT e.id, e.kind, e.to_email, e.subject, e.status, e.error, e.created_at, u.name AS by_name
         FROM hiring_emails e LEFT JOIN users u ON u.id = e.sent_by_id
        WHERE e.organization_id = :org AND e.application_id = :id ORDER BY e.created_at DESC`,
      { org, id }
    ),
    select(
      `SELECT a.id, a.stage, a.ai_score, a.applied_at, j.title AS job_title, j.job_code
         FROM hiring_applications a JOIN hiring_jobs j ON j.id = a.job_id AND j.organization_id = a.organization_id
        WHERE a.organization_id = :org AND a.candidate_id = :candidateId AND a.id <> :id AND a.deleted_at IS NULL
          ${applicationScopeSql(access)}
        ORDER BY a.applied_at DESC`,
      { org, id, candidateId: visible.candidate_id, ...scopeReplacements(access) }
    )
  ]);

  const current = analysisRows.find((x) => x.is_current) ?? null;
  return {
    id: str(r.id),
    stage: str(r.stage) as Stage,
    stage_changed_at: iso(r.stage_changed_at) || '',
    source: str(r.source) as ApplicationSource,
    connector_name: str(r.connector_name),
    applied_at: iso(r.applied_at) || '',
    cover_letter: str(r.cover_letter),
    expected_salary: str(r.expected_salary),
    notice_period: str(r.notice_period),
    answers: (r.answers && typeof r.answers === 'object' ? r.answers : {}) as Record<string, unknown>,
    resume_name: str(r.resume_name),
    resume_mime: str(r.resume_mime),
    resume_size: Number(r.resume_size) || 0,
    resume_text: str(r.resume_text),
    ai_status: str(r.ai_status),
    ai_error: str(r.ai_error),
    ai_score: num(r.ai_score),
    ai_band: (r.ai_band as Band) || null,
    hr_recommendation: (str(r.hr_recommendation) as Band | '') || '',
    hr_override_reason: str(r.hr_override_reason),
    hr_override_by_name: str(r.override_by_name),
    hr_override_at: iso(r.hr_override_at),
    decided_by_name: str(r.decided_by_name),
    decided_at: iso(r.decided_at),
    candidate: {
      id: str(r.candidate_id),
      first_name: str(r.first_name),
      last_name: str(r.last_name),
      name: `${str(r.first_name)} ${str(r.last_name)}`.trim(),
      email: str(r.email),
      phone: str(r.phone),
      location: str(r.location),
      current_company: str(r.current_company),
      current_title: str(r.current_title),
      total_experience: num(r.total_experience),
      skills: arr(r.skills),
      highest_qualification: str(r.highest_qualification),
      linkedin_url: str(r.linkedin_url),
      portfolio_url: str(r.portfolio_url)
    },
    job: {
      id: str(r.job_id),
      title: str(r.job_title),
      job_code: str(r.job_code),
      department: str(r.department_name),
      status: str(r.job_status),
      required_skills: arr(r.required_skills),
      hiring_manager_id: (r.hiring_manager_id as string) || null
    },
    analysis: current ? toAnalysis(current) : null,
    analysis_history: analysisRows.map((x) => ({ id: str(x.id), overall_score: Number(x.overall_score), band: str(x.band) as Band, created_at: iso(x.created_at) || '', provider: str(x.provider), model: str(x.model) })),
    history: history.map((h) => ({ id: str(h.id), from_stage: str(h.from_stage), to_stage: str(h.to_stage) as Stage, note: str(h.note), by: str(h.by_name) || 'System', at: iso(h.created_at) || '' })),
    notes: notes.map((n) => ({ id: str(n.id), body: str(n.body), author_id: (n.author_id as string) || null, author: str(n.author_name) || 'Former user', at: iso(n.created_at) || '' })),
    activities: activities.map((x) => ({ id: str(x.id), kind: str(x.kind), title: str(x.title), detail: str(x.detail), by: str(x.by_name) || 'System', at: iso(x.created_at) || '' })),
    emails: emails.map((e) => ({ id: str(e.id), kind: str(e.kind), to_email: str(e.to_email), subject: str(e.subject), status: str(e.status), error: str(e.error), by: str(e.by_name) || 'System', at: iso(e.created_at) || '' })),
    other_applications: others.map((o) => ({ id: str(o.id), job_title: str(o.job_title), job_code: str(o.job_code), stage: str(o.stage) as Stage, ai_score: num(o.ai_score), applied_at: iso(o.applied_at) || '' }))
  };
}

/* ------------------------------ HR actions ------------------------------ */

export interface StageChangeResult {
  id: string;
  from: Stage;
  to: Stage;
}

/**
 * Moves an application to another stage. Decision stages (shortlist, select,
 * hire, reject) need canDecide; anyone with access below that cannot move
 * stages at all. The UPDATE is conditional on the stage the caller saw, so
 * two people acting at once cannot both "win".
 */
export async function changeStage(id: string, to: Stage, opts: { access: HiringAccess; note: string }): Promise<StageChangeResult> {
  if (!opts.access.canDecide) throw new HiringError('Only HR can change a candidate’s stage.', 403);
  const app = await findVisibleApplication(id, opts.access);
  if (!app) throw new HiringError('Application not found.', 404);
  if (!canTransition(app.stage, to)) throw new HiringError(`A candidate in ${STAGE_LABEL[app.stage]} cannot be moved to ${STAGE_LABEL[to]}.`, 409);
  const org = await sqlOrgId('hiring stage change');
  const isDecision = DECISION_STAGES.includes(to);
  const note = multiline(opts.note, 4000);
  try {
    await inTransaction(async (t) => {
      const rows = await select(
        `UPDATE hiring_applications SET stage = :to, stage_changed_at = now(), updated_at = now(),
                decided_by_id = CASE WHEN :decision THEN :userId ELSE decided_by_id END,
                decided_at = CASE WHEN :decision THEN now() ELSE decided_at END
          WHERE organization_id = :org AND id = :id AND stage = :from AND deleted_at IS NULL RETURNING id`,
        { org, id, to, from: app.stage, decision: isDecision, userId: opts.access.userId },
        t
      );
      if (!rows.length) throw new HiringError('This candidate was just updated by someone else. Reload and try again.', 409);
      await recordStage(org, id, app.stage, to, note, opts.access.userId, t);
      await logActivity(org, id, 'stage', `Moved to ${STAGE_LABEL[to]}`, note ? `From ${STAGE_LABEL[app.stage]}. ${note}` : `From ${STAGE_LABEL[app.stage]}.`, opts.access.userId, t);
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new HiringError('This person already has another live application for this job, so this one cannot be reopened.', 409);
    throw error;
  }
  return { id, from: app.stage, to };
}

/** HR's own recommendation where it differs from the AI's — recorded with a reason, never silently. */
export async function overrideRecommendation(id: string, band: Band | '', reason: string, access: HiringAccess): Promise<void> {
  if (!access.canDecide) throw new HiringError('Only HR can override the AI recommendation.', 403);
  const app = await findVisibleApplication(id, access);
  if (!app) throw new HiringError('Application not found.', 404);
  const why = multiline(reason, 2000);
  if (band && why.length < 5) throw new HiringError('Give a reason for overriding the AI recommendation.');
  const org = await sqlOrgId('hiring override');
  await select(
    `UPDATE hiring_applications SET hr_recommendation = :band, hr_override_reason = :why,
            hr_override_by_id = CASE WHEN :band = '' THEN NULL ELSE CAST(:userId AS uuid) END,
            hr_override_at = CASE WHEN :band = '' THEN NULL ELSE now() END, updated_at = now()
      WHERE organization_id = :org AND id = :id RETURNING id`,
    { org, id, band, why: band ? why : '', userId: access.userId }
  );
  await logActivity(
    org,
    id,
    'override',
    band ? `HR recommendation set to ${BAND_LABEL[band]}` : 'HR override cleared',
    band ? why : 'The AI recommendation applies again.',
    access.userId
  );
}

export async function addNote(id: string, body: string, access: HiringAccess): Promise<void> {
  const app = await findVisibleApplication(id, access);
  if (!app) throw new HiringError('Application not found.', 404);
  const text = multiline(body, 5000);
  if (!text) throw new HiringError('Write a note first.');
  const org = await sqlOrgId('hiring note add');
  await select('INSERT INTO hiring_notes (organization_id, application_id, body, author_id) VALUES (:org, :id, :text, :userId) RETURNING id', {
    org,
    id,
    text,
    userId: access.userId
  });
  await logActivity(org, id, 'note', 'Note added', text.slice(0, 280), access.userId);
}

/** Authors delete their own notes; HR may delete any. */
export async function deleteNote(applicationId: string, noteId: string, access: HiringAccess): Promise<boolean> {
  if (!isId(noteId)) return false;
  const app = await findVisibleApplication(applicationId, access);
  if (!app) return false;
  const org = await sqlOrgId('hiring note delete');
  const rows = await select(
    `UPDATE hiring_notes SET deleted_at = now()
      WHERE organization_id = :org AND id = :noteId AND application_id = :applicationId AND deleted_at IS NULL
        AND (:any OR author_id = :userId) RETURNING id`,
    { org, noteId, applicationId, any: access.canDecide, userId: access.userId }
  );
  return rows.length > 0;
}

/** For the notifications sent when a new application has been analysed. */
export async function applicationSummary(id: string): Promise<{ candidate: string; email: string; first_name: string; job_title: string; job_code: string; hiring_manager_id: string | null; ai_score: number | null; ai_band: Band | null } | null> {
  if (!isId(id)) return null;
  const org = await sqlOrgId('hiring application summary');
  const [r] = await select(
    `SELECT c.first_name, c.last_name, c.email, j.title, j.job_code, j.hiring_manager_id, a.ai_score, a.ai_band
       FROM hiring_applications a
       JOIN hiring_candidates c ON c.id = a.candidate_id AND c.organization_id = a.organization_id
       JOIN hiring_jobs j ON j.id = a.job_id AND j.organization_id = a.organization_id
      WHERE a.organization_id = :org AND a.id = :id`,
    { org, id }
  );
  if (!r) return null;
  return {
    candidate: `${str(r.first_name)} ${str(r.last_name)}`.trim(),
    first_name: str(r.first_name),
    email: str(r.email),
    job_title: str(r.title),
    job_code: str(r.job_code),
    hiring_manager_id: (r.hiring_manager_id as string) || null,
    ai_score: num(r.ai_score),
    ai_band: (r.ai_band as Band) || null
  };
}

/**
 * What an interviewer-level viewer gets of a candidate: who they are meeting,
 * for which job, their resume (file and extracted text) and work background. Contact details, salary,
 * the AI analysis, HR notes, the pipeline history, activity and the email log
 * stay with HR and the hiring manager.
 */
export function interviewerView(d: ApplicationDetail): ApplicationDetail {
  return {
    ...d,
    source: d.source,
    connector_name: '',
    cover_letter: '',
    expected_salary: '',
    notice_period: '',
    answers: {},
    ai_status: '',
    ai_error: '',
    ai_score: null,
    ai_band: null,
    hr_recommendation: '',
    hr_override_reason: '',
    hr_override_by_name: '',
    hr_override_at: null,
    decided_by_name: '',
    decided_at: null,
    candidate: { ...d.candidate, email: '', phone: '', location: '', linkedin_url: '', portfolio_url: '' },
    job: { ...d.job, hiring_manager_id: null },
    analysis: null,
    analysis_history: [],
    history: [],
    notes: [],
    activities: [],
    emails: [],
    other_applications: []
  };
}
