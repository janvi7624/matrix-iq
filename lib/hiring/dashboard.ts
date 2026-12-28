import { sqlOrgId } from '../tenant/scoping';
import { select, iso, num, str } from './db';
import { applicationScopeSql, jobScopeSql, scopeReplacements, type HiringAccess } from './access';
import type { Band, Stage } from './pipeline';

// The Hiring dashboard's numbers — every figure scoped to what the viewer may
// see (a department manager's dashboard covers their own jobs only).

export interface HiringDashboard {
  jobs: { total: number; active: number; draft: number; paused: number; closed: number; vacancies: number };
  applications: {
    total: number;
    analyzed: number;
    pendingReview: number;
    shortlisted: number;
    rejected: number;
    interview: number;
    selected: number;
    hired: number;
    onHold: number;
    withdrawn: number;
    last30: number;
    averageScore: number | null;
  };
  upcomingInterviews: number;
  byStage: { stage: Stage; count: number }[];
  byBand: { band: Band | 'unscored'; count: number }[];
  bySource: { source: string; count: number }[];
  daily: { day: string; count: number }[];
  topJobs: { id: string; title: string; job_code: string; applications: number; shortlisted: number; avg_score: number | null }[];
  recent: { id: string; candidate: string; job_title: string; stage: Stage; ai_score: number | null; ai_band: Band | null; applied_at: string }[];
}

export async function getHiringDashboard(access: HiringAccess): Promise<HiringDashboard> {
  const org = await sqlOrgId('hiring dashboard');
  const scope = scopeReplacements(access);
  const appScope = applicationScopeSql(access);
  const base = `FROM hiring_applications a JOIN hiring_jobs j ON j.id = a.job_id AND j.organization_id = a.organization_id
                WHERE a.organization_id = :org AND a.deleted_at IS NULL AND j.deleted_at IS NULL ${appScope}`;

  const [jobs, apps, interviews, stages, bands, sources, daily, topJobs, recent] = await Promise.all([
    select(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status = 'active')::int AS active,
              count(*) FILTER (WHERE status = 'draft')::int AS draft,
              count(*) FILTER (WHERE status = 'paused')::int AS paused,
              count(*) FILTER (WHERE status = 'closed')::int AS closed,
              COALESCE(sum(vacancies) FILTER (WHERE status = 'active'), 0)::int AS vacancies
         FROM hiring_jobs j WHERE j.organization_id = :org AND j.deleted_at IS NULL ${jobScopeSql(access)}`,
      { org, ...scope }
    ),
    select(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE a.ai_status = 'completed')::int AS analyzed,
              count(*) FILTER (WHERE a.stage IN ('received','ai_analysis','hr_review'))::int AS pending_review,
              count(*) FILTER (WHERE a.stage = 'shortlisted')::int AS shortlisted,
              count(*) FILTER (WHERE a.stage = 'rejected')::int AS rejected,
              count(*) FILTER (WHERE a.stage = 'interview')::int AS interview,
              count(*) FILTER (WHERE a.stage = 'selected')::int AS selected,
              count(*) FILTER (WHERE a.stage = 'hired')::int AS hired,
              count(*) FILTER (WHERE a.stage = 'on_hold')::int AS on_hold,
              count(*) FILTER (WHERE a.stage = 'withdrawn')::int AS withdrawn,
              count(*) FILTER (WHERE a.applied_at >= now() - interval '30 days')::int AS last30,
              round(avg(a.ai_score))::int AS avg_score
         ${base}`,
      { org, ...scope }
    ),
    select(
      `SELECT count(*)::int AS n FROM hiring_interviews iv
         JOIN hiring_applications a ON a.id = iv.application_id AND a.organization_id = iv.organization_id
         JOIN hiring_jobs j ON j.id = a.job_id AND j.organization_id = a.organization_id
        WHERE iv.organization_id = :org AND iv.status = 'scheduled' AND iv.scheduled_at >= now() AND a.deleted_at IS NULL ${appScope}`,
      { org, ...scope }
    ),
    select(`SELECT a.stage, count(*)::int AS n ${base} GROUP BY a.stage`, { org, ...scope }),
    select(`SELECT COALESCE(NULLIF(a.hr_recommendation, ''), a.ai_band, 'unscored') AS band, count(*)::int AS n ${base} GROUP BY 1`, { org, ...scope }),
    select(`SELECT a.source, count(*)::int AS n ${base} GROUP BY a.source ORDER BY n DESC`, { org, ...scope }),
    select(
      `SELECT to_char(d.day, 'YYYY-MM-DD') AS day, COALESCE(x.n, 0)::int AS n
         FROM generate_series(((now() AT TIME ZONE 'Asia/Kolkata')::date - 29), (now() AT TIME ZONE 'Asia/Kolkata')::date, interval '1 day') AS d(day)
         LEFT JOIN (
           SELECT (a.applied_at AT TIME ZONE 'Asia/Kolkata')::date AS day, count(*) AS n ${base}
              AND a.applied_at >= now() - interval '31 days' GROUP BY 1
         ) x ON x.day = d.day::date
        ORDER BY d.day`,
      { org, ...scope }
    ),
    select(
      `SELECT j.id, j.title, j.job_code, count(*)::int AS applications,
              count(*) FILTER (WHERE a.stage = 'shortlisted')::int AS shortlisted, round(avg(a.ai_score))::int AS avg_score
         ${base} AND j.status = 'active' GROUP BY j.id, j.title, j.job_code ORDER BY applications DESC LIMIT 6`,
      { org, ...scope }
    ),
    select(
      `SELECT a.id, a.stage, a.ai_score, a.ai_band, a.applied_at, c.first_name, c.last_name, j.title AS job_title
         FROM hiring_applications a
         JOIN hiring_jobs j ON j.id = a.job_id AND j.organization_id = a.organization_id
         JOIN hiring_candidates c ON c.id = a.candidate_id AND c.organization_id = a.organization_id
        WHERE a.organization_id = :org AND a.deleted_at IS NULL ${appScope}
        ORDER BY a.applied_at DESC LIMIT 8`,
      { org, ...scope }
    )
  ]);

  const j = jobs[0] || {};
  const a = apps[0] || {};
  return {
    jobs: { total: Number(j.total) || 0, active: Number(j.active) || 0, draft: Number(j.draft) || 0, paused: Number(j.paused) || 0, closed: Number(j.closed) || 0, vacancies: Number(j.vacancies) || 0 },
    applications: {
      total: Number(a.total) || 0,
      analyzed: Number(a.analyzed) || 0,
      pendingReview: Number(a.pending_review) || 0,
      shortlisted: Number(a.shortlisted) || 0,
      rejected: Number(a.rejected) || 0,
      interview: Number(a.interview) || 0,
      selected: Number(a.selected) || 0,
      hired: Number(a.hired) || 0,
      onHold: Number(a.on_hold) || 0,
      withdrawn: Number(a.withdrawn) || 0,
      last30: Number(a.last30) || 0,
      averageScore: num(a.avg_score)
    },
    upcomingInterviews: Number(interviews[0]?.n) || 0,
    byStage: stages.map((s) => ({ stage: str(s.stage) as Stage, count: Number(s.n) || 0 })),
    byBand: bands.map((b) => ({ band: str(b.band) as Band | 'unscored', count: Number(b.n) || 0 })),
    bySource: sources.map((s) => ({ source: str(s.source), count: Number(s.n) || 0 })),
    daily: daily.map((d) => ({ day: str(d.day), count: Number(d.n) || 0 })),
    topJobs: topJobs.map((t) => ({ id: str(t.id), title: str(t.title), job_code: str(t.job_code), applications: Number(t.applications) || 0, shortlisted: Number(t.shortlisted) || 0, avg_score: num(t.avg_score) })),
    recent: recent.map((r) => ({
      id: str(r.id),
      candidate: `${str(r.first_name)} ${str(r.last_name)}`.trim(),
      job_title: str(r.job_title),
      stage: str(r.stage) as Stage,
      ai_score: num(r.ai_score),
      ai_band: (r.ai_band as Band) || null,
      applied_at: iso(r.applied_at) || ''
    }))
  };
}
