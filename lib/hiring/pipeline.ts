// HR → Hiring: the recruitment pipeline, match bands and labels.
//
// Pure and client-safe (no database, no server imports) — the views, the API
// routes and the unit tests all read the same rules from here, so what the
// UI offers and what the server accepts cannot drift apart.

export const STAGES = ['received', 'ai_analysis', 'hr_review', 'shortlisted', 'interview', 'selected', 'hired', 'rejected', 'on_hold', 'withdrawn'] as const;
export type Stage = (typeof STAGES)[number];

/** The main path, in order — the pipeline board's columns and the funnel. */
export const MAIN_PATH: readonly Stage[] = ['received', 'ai_analysis', 'hr_review', 'shortlisted', 'interview', 'selected', 'hired'];
/** Off-path outcomes, shown after the main path. */
export const SIDE_STAGES: readonly Stage[] = ['on_hold', 'rejected', 'withdrawn'];

export const STAGE_LABEL: Record<Stage, string> = {
  received: 'Application Received',
  ai_analysis: 'AI Analysis',
  hr_review: 'HR Review',
  shortlisted: 'Shortlisted',
  interview: 'Interview',
  selected: 'Selected',
  hired: 'Hired',
  rejected: 'Rejected',
  on_hold: 'On Hold',
  withdrawn: 'Withdrawn'
};

/** Tone keys used by the views' badge styles. */
export const STAGE_TONE: Record<Stage, 'neutral' | 'info' | 'warning' | 'success' | 'danger' | 'accent'> = {
  received: 'neutral',
  ai_analysis: 'info',
  hr_review: 'warning',
  shortlisted: 'accent',
  interview: 'info',
  selected: 'success',
  hired: 'success',
  rejected: 'danger',
  on_hold: 'warning',
  withdrawn: 'neutral'
};

export function isStage(value: unknown): value is Stage {
  return typeof value === 'string' && (STAGES as readonly string[]).includes(value);
}

/**
 * Which stage a person may move an application to from each stage.
 *
 * 'received' and 'ai_analysis' are entered by the system (submission, the
 * analysis job) — never offered as a manual target. 'hired' is final. A
 * rejected or withdrawn application can be reopened into HR Review, which is
 * how a mistaken rejection is undone without losing its history.
 */
const TRANSITIONS: Record<Stage, readonly Stage[]> = {
  received: ['hr_review', 'shortlisted', 'on_hold', 'rejected', 'withdrawn'],
  ai_analysis: ['hr_review', 'shortlisted', 'on_hold', 'rejected', 'withdrawn'],
  hr_review: ['shortlisted', 'on_hold', 'rejected', 'withdrawn'],
  shortlisted: ['interview', 'hr_review', 'on_hold', 'rejected', 'withdrawn'],
  interview: ['selected', 'shortlisted', 'on_hold', 'rejected', 'withdrawn'],
  selected: ['hired', 'interview', 'on_hold', 'rejected', 'withdrawn'],
  hired: [],
  rejected: ['hr_review'],
  on_hold: ['hr_review', 'shortlisted', 'interview', 'selected', 'rejected', 'withdrawn'],
  withdrawn: ['hr_review']
};

export function allowedTransitions(from: Stage): readonly Stage[] {
  return TRANSITIONS[from] ?? [];
}

export function canTransition(from: Stage, to: Stage): boolean {
  return from !== to && allowedTransitions(from).includes(to);
}

/** Stages that are a hiring DECISION: only HR may make them, and each may notify the candidate. */
export const DECISION_STAGES: readonly Stage[] = ['shortlisted', 'selected', 'hired', 'rejected'];

/** Candidate email that goes with entering a stage, if any. Hired has none — the offer is HR's own letter. */
export type CandidateEmailKind = 'application_received' | 'shortlisted' | 'interview_invitation' | 'selected' | 'rejected';
export const STAGE_EMAIL: Partial<Record<Stage, CandidateEmailKind>> = {
  shortlisted: 'shortlisted',
  selected: 'selected',
  rejected: 'rejected'
};

export const EMAIL_KIND_LABEL: Record<CandidateEmailKind, string> = {
  application_received: 'Application confirmation',
  shortlisted: 'Shortlist notification',
  interview_invitation: 'Interview invitation',
  selected: 'Selection email',
  rejected: 'Rejection email'
};

/* ------------------------------ match bands ------------------------------ */

export type Band = 'strong' | 'potential' | 'low';
export const BANDS: readonly Band[] = ['strong', 'potential', 'low'];

export const BAND_LABEL: Record<Band, string> = {
  strong: 'Strong Match',
  potential: 'Potential Match',
  low: 'Low Match'
};

export const BAND_TONE: Record<Band, 'success' | 'warning' | 'danger'> = {
  strong: 'success',
  potential: 'warning',
  low: 'danger'
};

export function isBand(value: unknown): value is Band {
  return typeof value === 'string' && (BANDS as readonly string[]).includes(value);
}

export interface Thresholds {
  strong: number;
  potential: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = { strong: 80, potential: 60 };

/** 80+ Strong, 60–79 Potential, below 60 Low (with the configured thresholds). */
export function bandForScore(score: number, thresholds: Thresholds = DEFAULT_THRESHOLDS): Band {
  if (score >= thresholds.strong) return 'strong';
  if (score >= thresholds.potential) return 'potential';
  return 'low';
}

export interface Weights {
  skills: number;
  experience: number;
  qualification: number;
}

export const DEFAULT_WEIGHTS: Weights = { skills: 50, experience: 30, qualification: 20 };

/**
 * The overall score, computed HERE from the three sub-scores rather than
 * taken from the model: the weighting is a business setting, and a computed
 * score is reproducible and explainable ("skills 90 × 50% + …"). Weights
 * that sum to zero fall back to an even split.
 */
export function overallScore(parts: { skills: number; experience: number; qualification: number }, weights: Weights = DEFAULT_WEIGHTS): number {
  const total = weights.skills + weights.experience + weights.qualification;
  const w = total > 0 ? weights : { skills: 1, experience: 1, qualification: 1 };
  const sum = w.skills + w.experience + w.qualification;
  const value = (parts.skills * w.skills + parts.experience * w.experience + parts.qualification * w.qualification) / sum;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/* ------------------------------ jobs ------------------------------ */

export const JOB_STATUSES = ['draft', 'active', 'paused', 'closed'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const JOB_STATUS_LABEL: Record<JobStatus, string> = { draft: 'Draft', active: 'Active', paused: 'Paused', closed: 'Closed' };

/** Lifecycle actions on a job and which statuses each applies to. */
export type JobAction = 'publish' | 'pause' | 'activate' | 'close';
export const JOB_ACTION_TARGET: Record<JobAction, JobStatus> = { publish: 'active', pause: 'paused', activate: 'active', close: 'closed' };
const JOB_ACTION_FROM: Record<JobAction, readonly JobStatus[]> = {
  publish: ['draft'],
  pause: ['active'],
  activate: ['paused', 'closed'],
  close: ['draft', 'active', 'paused']
};
export function jobActionAllowed(action: JobAction, from: JobStatus): boolean {
  return JOB_ACTION_FROM[action].includes(from);
}
export function jobActionsFor(status: JobStatus): JobAction[] {
  return (Object.keys(JOB_ACTION_FROM) as JobAction[]).filter((a) => jobActionAllowed(a, status));
}

export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'internship', 'temporary'] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export const EMPLOYMENT_TYPE_LABEL: Record<EmploymentType, string> = {
  full_time: 'Full-time',
  part_time: 'Part-time',
  contract: 'Contract',
  internship: 'Internship',
  temporary: 'Temporary'
};

export const WORK_MODES = ['onsite', 'remote', 'hybrid'] as const;
export type WorkMode = (typeof WORK_MODES)[number];
export const WORK_MODE_LABEL: Record<WorkMode, string> = { onsite: 'On-site', remote: 'Remote', hybrid: 'Hybrid' };

/** Is the job open to applicants right now? Active and not past its deadline (IST calendar day). */
export function jobAcceptsApplications(job: { status: string; deadline: string | null }, now: Date = new Date()): boolean {
  if (job.status !== 'active') return false;
  if (!job.deadline) return true;
  const istToday = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  return job.deadline >= istToday;
}

/* ------------------------------ sources & interviews ------------------------------ */

export const SOURCES = ['careers_page', 'website', 'manual', 'linkedin', 'naukri', 'indeed', 'monster', 'glassdoor', 'referral', 'other'] as const;
export type ApplicationSource = (typeof SOURCES)[number];
export const SOURCE_LABEL: Record<ApplicationSource, string> = {
  careers_page: 'Careers Page',
  website: 'Company Website',
  manual: 'Added by HR',
  linkedin: 'LinkedIn',
  naukri: 'Naukri',
  indeed: 'Indeed',
  monster: 'Monster',
  glassdoor: 'Glassdoor',
  referral: 'Referral',
  other: 'Other'
};

export const INTERVIEW_MODES = ['video', 'phone', 'in_person'] as const;
export type InterviewMode = (typeof INTERVIEW_MODES)[number];
export const INTERVIEW_MODE_LABEL: Record<InterviewMode, string> = { video: 'Video call', phone: 'Phone', in_person: 'In person' };

export const INTERVIEW_STATUSES = ['scheduled', 'completed', 'cancelled', 'no_show'] as const;
export type InterviewStatus = (typeof INTERVIEW_STATUSES)[number];
export const INTERVIEW_STATUS_LABEL: Record<InterviewStatus, string> = { scheduled: 'Scheduled', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show' };

export const FEEDBACK_RECOMMENDATIONS = ['strong_hire', 'hire', 'no_hire', 'strong_no_hire'] as const;
export type FeedbackRecommendation = (typeof FEEDBACK_RECOMMENDATIONS)[number];
export const FEEDBACK_LABEL: Record<FeedbackRecommendation, string> = {
  strong_hire: 'Strong hire',
  hire: 'Hire',
  no_hire: 'No hire',
  strong_no_hire: 'Strong no hire'
};

/** An interviewer's answer as the app shows it: Approved or Rejected. */
export type InterviewDecision = 'approved' | 'rejected';
export function decisionOf(recommendation: string): InterviewDecision | '' {
  if (recommendation === 'hire' || recommendation === 'strong_hire') return 'approved';
  if (recommendation === 'no_hire' || recommendation === 'strong_no_hire') return 'rejected';
  return '';
}
export const DECISION_LABEL: Record<InterviewDecision, string> = { approved: 'Approved', rejected: 'Rejected' };

export const AI_STATUS_LABEL: Record<string, string> = {
  pending: 'Queued',
  processing: 'Analysing',
  completed: 'Analysed',
  failed: 'Analysis failed',
  skipped: 'Not analysed'
};

/** The disclaimer shown beside every AI result. */
export const AI_ADVISORY_NOTE = 'AI analysis is advisory. It does not make hiring decisions — every shortlist, rejection and selection is made by an authorised HR user.';
