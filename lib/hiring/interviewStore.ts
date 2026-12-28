import { sqlOrgId } from '../tenant/scoping';
import { select, inTransaction, HiringError, iso, num, str, isId } from './db';
import { applicationScopeSql, scopeReplacements, type HiringAccess } from './access';
import { findVisibleApplication, logActivity, recordStage } from './applicationStore';
import {
  INTERVIEW_MODES,
  INTERVIEW_STATUSES,
  FEEDBACK_RECOMMENDATIONS,
  INTERVIEW_MODE_LABEL,
  FEEDBACK_LABEL,
  decisionOf,
  INTERVIEW_STATUS_LABEL,
  type InterviewMode,
  type InterviewStatus,
  type FeedbackRecommendation,
  type Stage
} from './pipeline';

export interface InterviewerRecord {
  user_id: string;
  name: string;
  rating: number | null;
  recommendation: FeedbackRecommendation | '';
  feedback: string;
  submitted_at: string | null;
  /** An open request from this interviewer to move the interview (null = none). */
  reschedule: { proposed_at: string; note: string; requested_at: string } | null;
}

export interface InterviewRecord {
  id: string;
  application_id: string;
  candidate_name: string;
  job_title: string;
  job_code: string;
  stage: Stage;
  round_name: string;
  mode: InterviewMode;
  scheduled_at: string;
  duration_minutes: number;
  location: string;
  instructions: string;
  status: InterviewStatus;
  invite_sent_at: string | null;
  created_by_name: string;
  interviewers: InterviewerRecord[];
}

export interface InterviewInput {
  round_name: string;
  mode: InterviewMode;
  scheduled_at: string;
  duration_minutes: number;
  location: string;
  instructions: string;
  interviewer_ids: string[];
}

/** Pure — exported for tests. */
export function parseInterviewInput(body: Record<string, unknown>, now: Date = new Date()): InterviewInput {
  const round_name = typeof body.round_name === 'string' ? body.round_name.trim().slice(0, 120) : '';
  if (round_name.length < 2) throw new HiringError('Name the interview round, e.g. "Technical round".');
  const mode = (INTERVIEW_MODES as readonly string[]).includes(String(body.mode)) ? (body.mode as InterviewMode) : 'video';
  const when = typeof body.scheduled_at === 'string' ? new Date(body.scheduled_at) : null;
  if (!when || Number.isNaN(when.getTime())) throw new HiringError('Choose the interview date and time.');
  if (when.getTime() < now.getTime() - 5 * 60_000) throw new HiringError('The interview time is in the past.');
  const duration = Number(body.duration_minutes ?? 45);
  if (!Number.isInteger(duration) || duration < 10 || duration > 480) throw new HiringError('Duration must be between 10 and 480 minutes.');
  const location = typeof body.location === 'string' ? body.location.trim().slice(0, 400) : '';
  if (mode === 'in_person' && !location) throw new HiringError('Add the interview address.');
  if (mode === 'video' && location && !/^https?:\/\//i.test(location)) throw new HiringError('The video link must start with https://.');
  const ids = Array.isArray(body.interviewer_ids) ? body.interviewer_ids.filter(isId) : [];
  if (!ids.length) throw new HiringError('Assign at least one interviewer.');
  return {
    round_name,
    mode,
    scheduled_at: when.toISOString(),
    duration_minutes: duration,
    location,
    instructions: typeof body.instructions === 'string' ? body.instructions.trim().slice(0, 4000) : '',
    interviewer_ids: [...new Set(ids)].slice(0, 10)
  };
}

const BASE = `
  SELECT iv.*, c.first_name, c.last_name, j.title AS job_title, j.job_code, a.stage, u.name AS created_by_name
    FROM hiring_interviews iv
    JOIN hiring_applications a ON a.id = iv.application_id AND a.organization_id = iv.organization_id
    JOIN hiring_candidates c ON c.id = a.candidate_id AND c.organization_id = a.organization_id
    JOIN hiring_jobs j ON j.id = a.job_id AND j.organization_id = a.organization_id
    LEFT JOIN users u ON u.id = iv.created_by_id`;

async function withInterviewers(org: string, rows: Record<string, unknown>[]): Promise<InterviewRecord[]> {
  if (!rows.length) return [];
  const people = await select(
    `SELECT hi.interview_id, hi.user_id, hi.rating, hi.recommendation, hi.feedback, hi.submitted_at,
            hi.reschedule_proposed_at, hi.reschedule_note, hi.reschedule_requested_at, u.name
       FROM hiring_interviewers hi LEFT JOIN users u ON u.id = hi.user_id
      WHERE hi.organization_id = :org AND hi.interview_id IN (:ids) ORDER BY u.name`,
    { org, ids: rows.map((r) => r.id) }
  );
  return rows.map((r) => ({
    id: str(r.id),
    application_id: str(r.application_id),
    candidate_name: `${str(r.first_name)} ${str(r.last_name)}`.trim(),
    job_title: str(r.job_title),
    job_code: str(r.job_code),
    stage: str(r.stage) as Stage,
    round_name: str(r.round_name),
    mode: str(r.mode) as InterviewMode,
    scheduled_at: iso(r.scheduled_at) || '',
    duration_minutes: Number(r.duration_minutes) || 45,
    location: str(r.location),
    instructions: str(r.instructions),
    status: str(r.status) as InterviewStatus,
    invite_sent_at: iso(r.invite_sent_at),
    created_by_name: str(r.created_by_name),
    interviewers: people
      .filter((p) => p.interview_id === r.id)
      .map((p) => ({
        user_id: str(p.user_id),
        name: str(p.name) || 'Former user',
        rating: num(p.rating),
        recommendation: (str(p.recommendation) as FeedbackRecommendation | '') || '',
        feedback: str(p.feedback),
        submitted_at: iso(p.submitted_at),
        reschedule: p.reschedule_requested_at
          ? { proposed_at: iso(p.reschedule_proposed_at) || '', note: str(p.reschedule_note), requested_at: iso(p.reschedule_requested_at) || '' }
          : null
      }))
  }));
}

export async function listInterviewsForApplication(applicationId: string, access: HiringAccess): Promise<InterviewRecord[]> {
  const app = await findVisibleApplication(applicationId, access);
  if (!app) return [];
  const org = await sqlOrgId('hiring interviews app');
  // An interviewer sees only the rounds they are on, not other panels' rounds.
  const mine =
    access.level === 'interviewer'
      ? 'AND EXISTS (SELECT 1 FROM hiring_interviewers m WHERE m.organization_id = iv.organization_id AND m.interview_id = iv.id AND m.user_id = :me)'
      : '';
  const rows = await select(`${BASE} WHERE iv.organization_id = :org AND iv.application_id = :id ${mine} ORDER BY iv.scheduled_at DESC`, { org, id: applicationId, me: access.userId });
  return withInterviewers(org, rows);
}

/** All interviews this viewer may see; `mine` = only those they are on. */
export async function listInterviews(access: HiringAccess, opts: { scope: 'upcoming' | 'past' | 'all'; mine: boolean }): Promise<InterviewRecord[]> {
  const org = await sqlOrgId('hiring interviews list');
  const when = opts.scope === 'upcoming' ? "AND iv.scheduled_at >= now() - interval '2 hours' AND iv.status = 'scheduled'" : opts.scope === 'past' ? "AND (iv.scheduled_at < now() - interval '2 hours' OR iv.status <> 'scheduled')" : '';
  const mine = opts.mine ? 'AND EXISTS (SELECT 1 FROM hiring_interviewers m WHERE m.organization_id = iv.organization_id AND m.interview_id = iv.id AND m.user_id = :me)' : '';
  const rows = await select(
    `${BASE}
      WHERE iv.organization_id = :org AND a.deleted_at IS NULL ${when} ${mine} ${applicationScopeSql(access)}
      ORDER BY iv.scheduled_at ${opts.scope === 'upcoming' ? 'ASC' : 'DESC'} LIMIT 300`,
    { org, me: access.userId, ...scopeReplacements(access) }
  );
  return withInterviewers(org, rows);
}

async function findInterview(org: string, id: string): Promise<{ id: string; application_id: string; status: InterviewStatus } | null> {
  if (!isId(id)) return null;
  const [row] = await select<{ id: string; application_id: string; status: InterviewStatus }>(
    'SELECT id, application_id, status FROM hiring_interviews WHERE organization_id = :org AND id = :id',
    { org, id }
  );
  return row ?? null;
}

async function assertInterviewers(org: string, ids: string[]): Promise<void> {
  const rows = await select<{ id: string }>(
    `SELECT id FROM users WHERE organization_id = :org AND id IN (:ids) AND status = 'active' AND "deletedAt" IS NULL`,
    { org, ids }
  );
  if (rows.length !== ids.length) throw new HiringError('One of the chosen interviewers is not an active user.');
}

/**
 * Schedules an interview. A Shortlisted / On Hold / HR Review candidate moves
 * to Interview as part of it (recorded as HR's action), since scheduling one
 * is what "moving to interview" means in practice.
 */
export async function scheduleInterview(applicationId: string, input: InterviewInput, access: HiringAccess): Promise<{ id: string; movedToInterview: boolean }> {
  if (!access.canDecide) throw new HiringError('Only HR can schedule interviews.', 403);
  const app = await findVisibleApplication(applicationId, access);
  if (!app) throw new HiringError('Application not found.', 404);
  if (['hired', 'rejected', 'withdrawn'].includes(app.stage)) throw new HiringError('This application is closed. Reopen it before scheduling an interview.', 409);
  const org = await sqlOrgId('hiring interview schedule');
  await assertInterviewers(org, input.interviewer_ids);
  let moved = false;
  const id = await inTransaction(async (t) => {
    const [row] = await select<{ id: string }>(
      `INSERT INTO hiring_interviews (organization_id, application_id, round_name, mode, scheduled_at, duration_minutes, location, instructions, created_by_id)
       VALUES (:org, :applicationId, :round_name, :mode, :scheduled_at, :duration_minutes, :location, :instructions, :userId) RETURNING id`,
      { org, applicationId, userId: access.userId, ...input },
      t
    );
    for (const userId of input.interviewer_ids) {
      await select('INSERT INTO hiring_interviewers (organization_id, interview_id, user_id) VALUES (:org, :interviewId, :userId) RETURNING user_id', { org, interviewId: row.id, userId }, t);
    }
    if (['received', 'ai_analysis', 'hr_review', 'shortlisted', 'on_hold'].includes(app.stage)) {
      const updated = await select(
        `UPDATE hiring_applications SET stage = 'interview', stage_changed_at = now(), updated_at = now()
          WHERE organization_id = :org AND id = :applicationId AND stage = :from RETURNING id`,
        { org, applicationId, from: app.stage },
        t
      );
      if (updated.length) {
        moved = true;
        await recordStage(org, applicationId, app.stage, 'interview', `Interview scheduled: ${input.round_name}`, access.userId, t);
      }
    }
    await logActivity(
      org,
      applicationId,
      'interview',
      `Interview scheduled: ${input.round_name}`,
      `${INTERVIEW_MODE_LABEL[input.mode]} on ${new Date(input.scheduled_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST, ${input.duration_minutes} min.`,
      access.userId,
      t
    );
    return row.id;
  });
  return { id, movedToInterview: moved };
}

export async function updateInterview(
  interviewId: string,
  patch: Partial<InterviewInput> & { status?: InterviewStatus },
  access: HiringAccess
): Promise<boolean> {
  if (!access.canDecide) throw new HiringError('Only HR can change interviews.', 403);
  const org = await sqlOrgId('hiring interview update');
  const iv = await findInterview(org, interviewId);
  if (!iv || !(await findVisibleApplication(iv.application_id, access))) return false;
  const status = patch.status && (INTERVIEW_STATUSES as readonly string[]).includes(patch.status) ? patch.status : null;
  await inTransaction(async (t) => {
    await select(
      `UPDATE hiring_interviews SET
          round_name = COALESCE(:round, round_name), mode = COALESCE(:mode, mode), scheduled_at = COALESCE(:at::timestamptz, scheduled_at),
          duration_minutes = COALESCE(:duration, duration_minutes), location = COALESCE(:location, location),
          instructions = COALESCE(:instructions, instructions), status = COALESCE(:status, status), updated_at = now()
        WHERE organization_id = :org AND id = :id RETURNING id`,
      {
        org,
        id: interviewId,
        round: patch.round_name ?? null,
        mode: patch.mode ?? null,
        at: patch.scheduled_at ?? null,
        duration: patch.duration_minutes ?? null,
        location: patch.location ?? null,
        instructions: patch.instructions ?? null,
        status
      },
      t
    );
    if (patch.interviewer_ids) {
      await assertInterviewers(org, patch.interviewer_ids);
      await select(
        'DELETE FROM hiring_interviewers WHERE organization_id = :org AND interview_id = :id AND user_id NOT IN (:keep) RETURNING user_id',
        { org, id: interviewId, keep: patch.interviewer_ids },
        t
      );
      for (const userId of patch.interviewer_ids) {
        await select(
          `INSERT INTO hiring_interviewers (organization_id, interview_id, user_id) VALUES (:org, :id, :userId)
           ON CONFLICT (interview_id, user_id) DO NOTHING RETURNING user_id`,
          { org, id: interviewId, userId },
          t
        );
      }
    }
    if (patch.scheduled_at || status === 'cancelled') {
      // A new time (or no interview at all) answers every open request to move it.
      await select(
        `UPDATE hiring_interviewers SET reschedule_proposed_at = NULL, reschedule_note = '', reschedule_requested_at = NULL
          WHERE organization_id = :org AND interview_id = :id AND reschedule_requested_at IS NOT NULL RETURNING user_id`,
        { org, id: interviewId },
        t
      );
    }
    const what = status ? `Interview marked ${INTERVIEW_STATUS_LABEL[status]}` : patch.scheduled_at ? 'Interview rescheduled' : 'Interview updated';
    await logActivity(org, iv.application_id, 'interview', what, '', access.userId, t);
  });
  return true;
}

export async function markInviteSent(interviewId: string): Promise<void> {
  const org = await sqlOrgId('hiring interview invite');
  await select('UPDATE hiring_interviews SET invite_sent_at = now() WHERE organization_id = :org AND id = :id RETURNING id', { org, id: interviewId });
}

export async function findInterviewForEmail(interviewId: string): Promise<{ application_id: string; round_name: string; scheduled_at: string; duration_minutes: number; mode: InterviewMode; location: string; instructions: string } | null> {
  const org = await sqlOrgId('hiring interview email');
  if (!isId(interviewId)) return null;
  const [r] = await select('SELECT * FROM hiring_interviews WHERE organization_id = :org AND id = :id', { org, id: interviewId });
  if (!r) return null;
  return {
    application_id: str(r.application_id),
    round_name: str(r.round_name),
    scheduled_at: iso(r.scheduled_at) || '',
    duration_minutes: Number(r.duration_minutes) || 45,
    mode: str(r.mode) as InterviewMode,
    location: str(r.location),
    instructions: str(r.instructions)
  };
}

/**
 * An interviewer approves or rejects the candidate after THEIR round (HR may
 * record it on behalf of a named interviewer, attributed to the HR user in
 * the activity log). Rating is optional; a rejection needs a reason, since
 * HR acts on it. The decision is advisory to HR — it does not move the
 * candidate's stage; HR does that.
 */
export async function submitFeedback(
  interviewId: string,
  input: { rating: unknown; recommendation: unknown; feedback: unknown; onBehalfOf?: unknown },
  access: HiringAccess
): Promise<{ applicationId: string; decision: 'approved' | 'rejected'; byUserId: string; feedback: string } | null> {
  const org = await sqlOrgId('hiring feedback');
  const iv = await findInterview(org, interviewId);
  if (!iv || !(await findVisibleApplication(iv.application_id, access))) return null;
  if (iv.status === 'cancelled') throw new HiringError('This interview was cancelled.', 409);
  const target = access.canDecide && isId(input.onBehalfOf) ? input.onBehalfOf : access.userId;
  const ratingRaw = input.rating === null || input.rating === undefined || input.rating === '' ? null : Number(input.rating);
  if (ratingRaw !== null && (!Number.isInteger(ratingRaw) || ratingRaw < 1 || ratingRaw > 5)) throw new HiringError('The rating must be from 1 to 5.');
  if (!(FEEDBACK_RECOMMENDATIONS as readonly string[]).includes(String(input.recommendation))) throw new HiringError('Choose Approve or Reject.');
  const rec = input.recommendation as FeedbackRecommendation;
  const decision = decisionOf(rec) as 'approved' | 'rejected';
  const feedback = typeof input.feedback === 'string' ? input.feedback.trim().slice(0, 6000) : '';
  if (decision === 'rejected' && feedback.length < 5) throw new HiringError('Give a short reason for rejecting — HR acts on it.');
  const rows = await select(
    `UPDATE hiring_interviewers SET rating = :rating, recommendation = :rec, feedback = :feedback, submitted_at = now()
      WHERE organization_id = :org AND interview_id = :id AND user_id = :target RETURNING user_id`,
    { org, id: interviewId, target, rating: ratingRaw, rec, feedback }
  );
  if (!rows.length) throw new HiringError(target === access.userId ? 'You are not an interviewer on this interview.' : 'That person is not an interviewer on this interview.', 403);
  // The first decision on a scheduled interview whose time has come marks it
  // completed (a decision recorded ahead of time leaves it scheduled).
  await select(
    `UPDATE hiring_interviews SET status = 'completed', updated_at = now()
      WHERE organization_id = :org AND id = :id AND status = 'scheduled' AND scheduled_at <= now() RETURNING id`,
    { org, id: interviewId }
  );
  await logActivity(
    org,
    iv.application_id,
    'feedback',
    `Interviewer ${decision === 'approved' ? 'approved' : 'rejected'} the candidate (${FEEDBACK_LABEL[rec]}${ratingRaw ? `, ${ratingRaw}/5` : ''})`,
    feedback.slice(0, 600),
    access.userId
  );
  return { applicationId: iv.application_id, decision, byUserId: target, feedback };
}

/** An interviewer asks HR to move the interview to another time. Only HR changes the schedule. */
export async function requestReschedule(
  interviewId: string,
  input: { proposed_at: unknown; note: unknown },
  access: HiringAccess,
  now: Date = new Date()
): Promise<{ applicationId: string; proposedAt: string; note: string } | null> {
  const org = await sqlOrgId('hiring reschedule request');
  const iv = await findInterview(org, interviewId);
  if (!iv || !(await findVisibleApplication(iv.application_id, access))) return null;
  if (iv.status !== 'scheduled') throw new HiringError('Only a scheduled interview can be moved.', 409);
  const when = typeof input.proposed_at === 'string' ? new Date(input.proposed_at) : null;
  if (!when || Number.isNaN(when.getTime())) throw new HiringError('Choose the time you suggest.');
  if (when.getTime() < now.getTime()) throw new HiringError('The suggested time is in the past.');
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 1000) : '';
  if (note.length < 3) throw new HiringError('Say briefly why the interview needs to move.');
  const rows = await select(
    `UPDATE hiring_interviewers SET reschedule_proposed_at = :at, reschedule_note = :note, reschedule_requested_at = now()
      WHERE organization_id = :org AND interview_id = :id AND user_id = :me RETURNING user_id`,
    { org, id: interviewId, me: access.userId, at: when.toISOString(), note }
  );
  if (!rows.length) throw new HiringError('You are not an interviewer on this interview.', 403);
  await logActivity(org, iv.application_id, 'interview', 'Interviewer asked to reschedule', note, access.userId);
  return { applicationId: iv.application_id, proposedAt: when.toISOString(), note };
}

/** HR closes an interviewer's reschedule request without moving the interview. */
export async function dismissReschedule(interviewId: string, userId: unknown, access: HiringAccess): Promise<boolean> {
  if (!access.canDecide) throw new HiringError('Only HR can answer reschedule requests.', 403);
  if (!isId(userId)) throw new HiringError('Unknown interviewer.');
  const org = await sqlOrgId('hiring reschedule dismiss');
  const iv = await findInterview(org, interviewId);
  if (!iv || !(await findVisibleApplication(iv.application_id, access))) return false;
  await select(
    `UPDATE hiring_interviewers SET reschedule_proposed_at = NULL, reschedule_note = '', reschedule_requested_at = NULL
      WHERE organization_id = :org AND interview_id = :id AND user_id = :userId RETURNING user_id`,
    { org, id: interviewId, userId }
  );
  await logActivity(org, iv.application_id, 'interview', 'Reschedule request declined by HR', '', access.userId);
  return true;
}
