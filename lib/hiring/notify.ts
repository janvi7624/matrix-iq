import { sqlOrgId } from '../tenant/scoping';
import { sendHiringCandidateEmail } from '../email/notifications';
import { notifyUsers } from '../notificationStore';
import { listDepartmentManagers, findHrManagers } from '../departmentStore';
import { select, str } from './db';
import { resolveHiringAccess } from './access';
import { logActivity, applicationSummary } from './applicationStore';
import { BAND_LABEL, EMAIL_KIND_LABEL, INTERVIEW_MODE_LABEL, type Band, type CandidateEmailKind, type InterviewMode } from './pipeline';

// Candidate emails and in-app alerts for HR → Hiring.
//
// Every candidate email goes through sendCandidateEmail, which records it in
// hiring_emails and the activity timeline whatever the outcome. Decision
// emails (shortlist, interview, selection, rejection) are only ever called
// from HR action routes that have already checked canDecide; the application
// confirmation is the one automatic email.

export interface InterviewForEmail {
  round_name: string;
  scheduled_at: string;
  duration_minutes: number;
  mode: InterviewMode;
  location: string;
  instructions: string;
}

export function formatIst(isoString: string): string {
  return new Date(isoString).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  }) + ' IST';
}

export async function sendCandidateEmail(
  applicationId: string,
  kind: CandidateEmailKind,
  opts: { actorId: string | null; message?: string; interview?: InterviewForEmail }
): Promise<{ status: 'sent' | 'skipped' | 'failed'; error: string }> {
  const org = await sqlOrgId('hiring email');
  const [r] = await select(
    `SELECT c.first_name, c.email, j.title, j.job_code
       FROM hiring_applications a
       JOIN hiring_candidates c ON c.id = a.candidate_id AND c.organization_id = a.organization_id
       JOIN hiring_jobs j ON j.id = a.job_id AND j.organization_id = a.organization_id
      WHERE a.organization_id = :org AND a.id = :id`,
    { org, id: applicationId }
  );
  if (!r) return { status: 'failed', error: 'Application not found.' };
  const iv = opts.interview;
  const result = await sendHiringCandidateEmail({
    email: str(r.email),
    kind,
    firstName: str(r.first_name),
    jobTitle: str(r.title),
    jobCode: str(r.job_code),
    message: opts.message,
    interview: iv
      ? {
          round: iv.round_name,
          when: formatIst(iv.scheduled_at),
          durationMinutes: iv.duration_minutes,
          mode: INTERVIEW_MODE_LABEL[iv.mode],
          location: iv.location,
          instructions: iv.instructions
        }
      : undefined
  });
  await select(
    `INSERT INTO hiring_emails (organization_id, application_id, kind, to_email, subject, status, error, sent_by_id)
     VALUES (:org, :id, :kind, :to, :subject, :status, :error, :actorId) RETURNING id`,
    { org, id: applicationId, kind, to: str(r.email), subject: result.subject.slice(0, 250), status: result.status, error: result.error, actorId: opts.actorId }
  );
  const label = EMAIL_KIND_LABEL[kind];
  await logActivity(
    org,
    applicationId,
    'email',
    result.status === 'sent' ? `${label} sent` : result.status === 'skipped' ? `${label} not sent` : `${label} failed`,
    result.status === 'sent' ? `To ${str(r.email)}` : result.error,
    opts.actorId
  );
  return { status: result.status, error: result.error };
}

/**
 * HR-role users, the HR department's managers, and the job's hiring manager —
 * by username. Any employee can be picked as a job's hiring manager, and being
 * picked does not open Hiring to them, so they are alerted only when they can
 * open every candidate of that job (lib/hiring/access.ts). An interviewer sees
 * only their own interviews and is told about those by notifyInterviewers.
 */
async function hiringTeamUsernames(hiringManagerId: string | null): Promise<string[]> {
  const org = await sqlOrgId('hiring team');
  const rows = await select<{ id: string; username: string; role: string | null }>(
    `SELECT u.id, u.username, r.key AS role FROM users u LEFT JOIN roles r ON r.id = u."roleId"
      WHERE u.organization_id = :org AND u.status = 'active' AND u."deletedAt" IS NULL
        AND (r.key = 'hr' OR u.id = :hm)`,
    { org, hm: hiringManagerId || '00000000-0000-0000-0000-000000000000' }
  );
  const team: string[] = [];
  for (const u of rows) {
    if (u.role !== 'hr') {
      const access = await resolveHiringAccess({ userId: u.id, username: u.username, role: u.role ?? '' });
      if (!access || access.level === 'interviewer') continue;
    }
    team.push(u.username);
  }
  const hrManagers = findHrManagers(await listDepartmentManagers()).map((m) => m.username);
  return [...new Set([...team, ...hrManagers])];
}

/** In-app alert to the hiring team once a new application has been processed. */
export async function notifyNewApplication(
  applicationId: string,
  info: { candidate: string; job_title: string; job_code: string; hiring_manager_id: string | null; ai_score: number | null; ai_band: Band | null }
): Promise<void> {
  try {
    const usernames = await hiringTeamUsernames(info.hiring_manager_id);
    const score = info.ai_score !== null && info.ai_band ? ` — AI score ${info.ai_score} (${BAND_LABEL[info.ai_band]})` : '';
    await notifyUsers(usernames, {
      title: `New application: ${info.candidate}`,
      body: `${info.job_title} (${info.job_code})${score}. Ready for HR review.`,
      type: 'hiring_application',
      entityType: 'hiring_application',
      entityId: applicationId
    });
  } catch {
    // never block the pipeline over a notification
  }
}

/** In-app alert to people newly assigned to an interview. */
export async function notifyInterviewers(applicationId: string, userIds: string[], text: { candidate: string; job_title: string; when: string }): Promise<void> {
  if (!userIds.length) return;
  try {
    const org = await sqlOrgId('hiring interviewers notify');
    const rows = await select<{ username: string }>('SELECT username FROM users WHERE organization_id = :org AND id IN (:ids) AND "deletedAt" IS NULL', { org, ids: userIds });
    await notifyUsers(
      rows.map((r) => r.username),
      {
        title: `Interview assigned: ${text.candidate}`,
        body: `${text.job_title} — ${text.when}. Open the candidate to review the resume and record your feedback.`,
        type: 'hiring_interview',
        entityType: 'hiring_application',
        entityId: applicationId
      }
    );
  } catch {
    // never block the action over a notification
  }
}

/**
 * In-app alert to the hiring team when an interviewer answers: approved,
 * rejected, or asked to move the interview. HR sees it without opening the
 * candidate first.
 */
export async function notifyInterviewResponse(
  applicationId: string,
  response: { kind: 'approved' | 'rejected'; interviewer: string; note: string } | { kind: 'reschedule'; interviewer: string; note: string; proposedAt: string }
): Promise<void> {
  try {
    const info = await applicationSummary(applicationId);
    if (!info) return;
    const usernames = await hiringTeamUsernames(info.hiring_manager_id);
    const title =
      response.kind === 'reschedule'
        ? `Reschedule requested: ${info.candidate}`
        : `${response.interviewer} ${response.kind === 'approved' ? 'approved' : 'rejected'} ${info.candidate}`;
    const body =
      response.kind === 'reschedule'
        ? `${response.interviewer} suggests ${formatIst(response.proposedAt)} for ${info.job_title}. ${response.note}`
        : `${info.job_title} (${info.job_code})${response.note ? ` — ${response.note.slice(0, 200)}` : ''}`;
    await notifyUsers(usernames, { title, body, type: 'hiring_interview', entityType: 'hiring_application', entityId: applicationId });
  } catch {
    // never block the action over a notification
  }
}
