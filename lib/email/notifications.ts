// Feature-facing email functions. Each one composes a template + the common
// sendEmail() service and never throws — a notification failure must never
// surface as a failure of the feature that triggered it (see callers).
// Future additions live here too: sendQuotationEmail(), sendDemoScheduledEmail(), sendGenericEmail().
import { sendEmail, isEmailConfigured, isEmailSuppressed } from './emailService';
import { renderServiceEndingEmail, ServiceEndingEmailData } from './templates/serviceEnding';
import { renderUserCreatedEmail, UserCreatedEmailData } from './templates/userCreated';
import { renderAccountChangedEmail, AccountChangedEmailData } from './templates/accountChanged';
import { renderPasswordChangedEmail, PasswordChangedEmailData } from './templates/passwordChanged';
import { renderQuotationStatusChangedEmail, QuotationStatusChangedEmailData } from './templates/quotationStatusChanged';
import { renderDemoLifecycleEmail, DemoLifecycleEmailData } from './templates/demoLifecycle';
import { renderProjectLifecycleEmail, ProjectLifecycleEmailData } from './templates/projectLifecycle';
import { renderTaskLifecycleEmail, TaskLifecycleEmailData } from './templates/taskLifecycle';
import { renderTaskAssignmentEmail, TaskAssignmentEmailData } from './templates/taskAssignment';
import { renderProcurementLifecycleEmail, ProcurementLifecycleEmailData } from './templates/procurementLifecycle';
import { renderMarketingRequestLifecycleEmail, MarketingRequestLifecycleEmailData } from './templates/marketingRequestLifecycle';
import { renderFieldOpsLifecycleEmail, FieldOpsLifecycleEmailData } from './templates/fieldOpsLifecycle';
import { renderReimbursementLifecycleEmail, ReimbursementLifecycleEmailData } from './templates/reimbursementLifecycle';
import { renderCelebrationEmail, CelebrationEmailData } from './templates/celebration';
import { renderFestivalEmail, FestivalEmailData } from './templates/festival';
import { renderMissingBillsEmail, MissingBillsEmailData } from './templates/missingBills';
import { renderAdminExpenseNoticeEmail, AdminExpenseNoticeEmailData } from './templates/adminExpenseNotice';
import { renderAccountsPaymentDoneEmail, AccountsPaymentDoneEmailData } from './templates/accountsPaymentDone';
import { renderLeadHandoverEmail, LeadHandoverEmailData } from './templates/leadHandover';
import { renderMissingProjectDetailsEmail, MissingProjectDetailsEmailData } from './templates/missingProjectDetails';
import { renderDailyReportEmail, DailyReportEmailData } from './templates/dailyReport';
import { renderBackOfficeMonthlySummaryEmail, BackOfficeMonthlySummaryEmailData } from './templates/backOfficeMonthlySummary';
import { renderDailyReportMonthlySummaryEmail, DailyReportMonthlySummaryEmailData } from './templates/dailyReportMonthlySummary';
import { renderHiringCandidateEmail, HiringCandidateEmailData } from './templates/hiringCandidate';
import { withEmailBranding, type RenderedEmail } from './templates/layout';
import { safeCurrentOrgBranding } from '../safeOrgBranding';
import { POWERED_BY } from '../orgBrandingShared';

// Renders a template as the organization the email is sent for — the
// current request's or job's (header logo/name, footer legal name; see
// renderEmailShell). safeCurrentOrgBranding never throws, so a branding lookup
// can never stop a notification; without one the mail looks as it always
// has. The plain-text part gets the same "Powered by MatrixIQ" line as the
// HTML footer.
async function branded(render: () => RenderedEmail): Promise<RenderedEmail> {
  const branding = await safeCurrentOrgBranding();
  const email = withEmailBranding(branding, render);
  return { ...email, text: `${email.text}

${POWERED_BY}` };
}

// APP_URL must be this app's absolute public origin (e.g.
// https://app.example.com, see .env.example) — every link embedded in an
// outgoing email (login, project, task, quotation, ...) is built from it.
// A missing/blank APP_URL used to fail silently: callers fell back to a bare
// relative path like "/projects/<id>", which has no meaning inside an email
// — there is no "current page" for a mail client to resolve a relative href
// against, so the link either does nothing or resolves against the wrong
// origin entirely and 404s there. That produced exactly this symptom: a
// real, well-formed email whose "View Project" button 404s on click. Since
// this function never throws (see the file header — a notification failure
// must never break the feature that triggered it), the fallback behavior is
// unchanged; what changes is that a misconfigured deployment now logs a
// loud, unmistakable server-side error the first time it happens, instead of
// only surfacing when a user reports a broken link days later.
let warnedMissingAppUrl = false;
function resolveAppUrl(): string {
  const value = process.env.APP_URL?.replace(/\/+$/, '') || '';
  if (!value && !warnedMissingAppUrl) {
    warnedMissingAppUrl = true;
    console.error(
      '[email] APP_URL is not set. Every link in outgoing emails (login, project, task, quotation, ...) will be a relative path and will not resolve correctly when clicked from an email client. Set APP_URL to this deployment\'s public origin (e.g. https://matrix-iq.nantatech.com) in the server environment — see .env.example.'
    );
  }
  return value;
}

function resolveLoginUrl(): string {
  const base = resolveAppUrl();
  return base ? `${base}/login` : '/login';
}

export async function sendUserCreatedEmail(data: Omit<UserCreatedEmailData, 'loginUrl'> & { loginUrl?: string }): Promise<void> {
  if (!data.email) return;

  try {
    // loginUrl: an organization other than the default signs in at its own
    // address (lib/tenant/hostSlug.ts orgLoginUrl).
    const { subject, html, text } = await branded(() => renderUserCreatedEmail({ ...data, loginUrl: data.loginUrl || resolveLoginUrl() }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(
      `[email] User "${data.username}" was created successfully but the welcome email could not be sent:`,
      error instanceof Error ? error.message : error
    );
  }
}

export async function sendServiceEndingEmail(data: { email: string } & Omit<ServiceEndingEmailData, 'loginUrl'>): Promise<void> {
  if (!data.email) return;

  try {
    const { subject, html, text } = await branded(() => renderServiceEndingEmail({ ...data, loginUrl: resolveLoginUrl() }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(`[email] The service-ending reminder for "${data.organizationName}" could not be sent:`, error instanceof Error ? error.message : error);
  }
}

export async function sendAccountChangedEmail(data: { email: string; username: string } & Omit<AccountChangedEmailData, 'loginUrl'>): Promise<void> {
  if (!data.email) return;

  try {
    const { subject, html, text } = await branded(() => renderAccountChangedEmail({ ...data, loginUrl: resolveLoginUrl() }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(
      `[email] User "${data.username}" was updated successfully but the account-change email could not be sent:`,
      error instanceof Error ? error.message : error
    );
  }
}

export async function sendPasswordChangedEmail(data: { email: string } & Omit<PasswordChangedEmailData, 'loginUrl'>): Promise<void> {
  if (!data.email) return;

  try {
    const { subject, html, text } = await branded(() => renderPasswordChangedEmail({ ...data, loginUrl: resolveLoginUrl() }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(
      `[email] User "${data.username}"'s password was changed successfully but the notification email could not be sent:`,
      error instanceof Error ? error.message : error
    );
  }
}

export async function sendQuotationStatusEmail(
  data: { email: string } & Omit<QuotationStatusChangedEmailData, 'quotationsUrl'>
): Promise<void> {
  if (!data.email) return;

  try {
    const appUrl = resolveAppUrl();
    const quotationsUrl = appUrl ? `${appUrl}/my-quotations` : '/my-quotations';
    const { subject, html, text } = await branded(() => renderQuotationStatusChangedEmail({ ...data, quotationsUrl }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(
      `[email] Quotation "${data.quotationNumber}" status changed successfully but the notification email could not be sent:`,
      error instanceof Error ? error.message : error
    );
  }
}

// Sends to one recipient at a time (called in a loop at the route level for
// group recipients like "all department managers") so each person gets a
// personalized "Hello <name>" rather than one email addressed to a group.
export async function sendDemoLifecycleEmail(data: { email: string } & Omit<DemoLifecycleEmailData, 'demoUrl'>): Promise<void> {
  if (!data.email) return;

  try {
    const appUrl = resolveAppUrl();
    const demoUrl = appUrl ? `${appUrl}/demo-schedule` : '/demo-schedule';
    const { subject, html, text } = await branded(() => renderDemoLifecycleEmail({ ...data, demoUrl }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(`[email] Demo lifecycle event "${data.event}" processed successfully but the notification email could not be sent:`, error instanceof Error ? error.message : error);
  }
}

export async function sendProjectLifecycleEmail(
  data: { email: string; projectId: string; projectKind: 'sales' | 'tms' } & Omit<ProjectLifecycleEmailData, 'projectUrl'>
): Promise<void> {
  if (!data.email) return;

  try {
    const appUrl = resolveAppUrl();
    const path = data.projectKind === 'tms' ? `/tms/projects/${data.projectId}` : `/projects/${data.projectId}`;
    const projectUrl = appUrl ? `${appUrl}${path}` : path;
    const { subject, html, text } = await branded(() => renderProjectLifecycleEmail({ ...data, projectUrl }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(`[email] Project lifecycle event "${data.event}" processed successfully but the notification email could not be sent:`, error instanceof Error ? error.message : error);
  }
}

export async function sendTaskLifecycleEmail(data: { email: string } & Omit<TaskLifecycleEmailData, 'tasksUrl'>): Promise<void> {
  if (!data.email) return;

  try {
    const appUrl = resolveAppUrl();
    const tasksUrl = appUrl ? `${appUrl}/tms/tasks` : '/tms/tasks';
    const { subject, html, text } = await branded(() => renderTaskLifecycleEmail({ ...data, tasksUrl }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(`[email] Task lifecycle event "${data.event}" processed successfully but the notification email could not be sent:`, error instanceof Error ? error.message : error);
  }
}

// Task Planner (GeneralTask, app/api/admin/task-assignment + .../reassign) —
// a distinct, per-department task, not a TMS project task, so it gets its
// own template/sender rather than reusing sendTaskLifecycleEmail (which
// requires a projectName this task kind doesn't have).
export async function sendTaskAssignedEmail(data: { email: string } & Omit<TaskAssignmentEmailData, 'tasksUrl'>): Promise<void> {
  if (!data.email) return;

  try {
    const appUrl = resolveAppUrl();
    const tasksUrl = appUrl ? `${appUrl}/admin/task-planner` : '/admin/task-planner';
    const { subject, html, text } = await branded(() => renderTaskAssignmentEmail({ ...data, tasksUrl }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error('[email] Task was assigned successfully but the notification email could not be sent:', error instanceof Error ? error.message : error);
  }
}

// urlPath is the exact route to link to (the BOM/procurement/PO pipeline
// spans three different detail pages — /tms/bom-requests/:id,
// /tms/procurement/:id, and the parent project's page for a PO — so the
// caller supplies it directly rather than this function guessing from event).
export async function sendProcurementLifecycleEmail(
  data: { email: string; urlPath: string } & Omit<ProcurementLifecycleEmailData, 'procurementUrl'>
): Promise<void> {
  if (!data.email) return;

  try {
    const appUrl = resolveAppUrl();
    const procurementUrl = appUrl ? `${appUrl}${data.urlPath}` : data.urlPath;
    const { subject, html, text } = await branded(() => renderProcurementLifecycleEmail({ ...data, procurementUrl }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(`[email] Procurement lifecycle event "${data.event}" processed successfully but the notification email could not be sent:`, error instanceof Error ? error.message : error);
  }
}

export async function sendMarketingRequestLifecycleEmail(
  data: { email: string } & Omit<MarketingRequestLifecycleEmailData, 'requestsUrl'>
): Promise<void> {
  if (!data.email) return;

  try {
    const appUrl = resolveAppUrl();
    const requestsUrl = appUrl ? `${appUrl}/marketing-requests` : '/marketing-requests';
    const { subject, html, text } = await branded(() => renderMarketingRequestLifecycleEmail({ ...data, requestsUrl }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(`[email] Marketing request lifecycle event "${data.event}" processed successfully but the notification email could not be sent:`, error instanceof Error ? error.message : error);
  }
}

// urlPath varies by event (/site-visits, /installation, /backoffice) — see
// callers.
export async function sendFieldOpsLifecycleEmail(data: { email: string; urlPath: string } & Omit<FieldOpsLifecycleEmailData, 'url'>): Promise<void> {
  if (!data.email) return;

  try {
    const appUrl = resolveAppUrl();
    const url = appUrl ? `${appUrl}${data.urlPath}` : data.urlPath;
    const { subject, html, text } = await branded(() => renderFieldOpsLifecycleEmail({ ...data, url }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(`[email] Field ops lifecycle event "${data.event}" processed successfully but the notification email could not be sent:`, error instanceof Error ? error.message : error);
  }
}

export async function sendReimbursementLifecycleEmail(
  data: { email: string } & Omit<ReimbursementLifecycleEmailData, 'reimbursementUrl'>
): Promise<void> {
  if (!data.email) return;

  try {
    const appUrl = resolveAppUrl();
    const reimbursementUrl = appUrl ? `${appUrl}/reimbursement` : '/reimbursement';
    const { subject, html, text } = await branded(() => renderReimbursementLifecycleEmail({ ...data, reimbursementUrl }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(`[email] Reimbursement lifecycle event "${data.event}" processed successfully but the notification email could not be sent:`, error instanceof Error ? error.message : error);
  }
}

// "Please upload your bills again" — see lib/missingBills.ts. Never throws, like
// every sender here; the caller counts it as attempted.
export async function sendMissingBillsEmail(data: { email: string } & Omit<MissingBillsEmailData, 'reimbursementUrl'>): Promise<void> {
  if (!data.email) return;

  try {
    const appUrl = resolveAppUrl();
    const reimbursementUrl = appUrl ? `${appUrl}/reimbursement` : '/reimbursement';
    const { subject, html, text } = await branded(() => renderMissingBillsEmail({ name: data.name, bills: data.bills, reimbursementUrl }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error('[email] Missing-bills request processed successfully but the notification email could not be sent:', error instanceof Error ? error.message : error);
  }
}

// "Please complete these projects" — sent to the owner of a project whose
// mandatory fields are still blank. Unlike every other sender in this file it
// reports whether the mail actually went out: it is driven by a sweep over
// whoever currently has blanks, and a sweep that silently skipped half its
// recipients is worse than one that never ran. Still never throws.
export async function sendMissingProjectDetailsEmail(
  data: { email: string } & Omit<MissingProjectDetailsEmailData, 'projectsUrl' | 'tmsUrl'>
): Promise<boolean> {
  if (!data.email) return false;

  try {
    const appUrl = resolveAppUrl();
    const projectsUrl = appUrl ? `${appUrl}/projects` : '/projects';
    const tmsUrl = appUrl ? `${appUrl}/tms/projects` : '/tms/projects';
    const { subject, html, text } = await branded(() => renderMissingProjectDetailsEmail({ name: data.name, items: data.items, projectsUrl, tmsUrl }));
    await sendEmail({ to: data.email, subject, html, text });
    return true;
  } catch (error) {
    console.error(`[email] Missing-project-details reminder could not be sent to ${data.email}:`, error instanceof Error ? error.message : error);
    return false;
  }
}

export async function sendCelebrationEmail(data: { email: string } & CelebrationEmailData): Promise<void> {
  if (!data.email) return;

  try {
    const { subject, html, text } = await branded(() => renderCelebrationEmail(data));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(
      `[email] Celebration (${data.type}/${data.audience}) for "${data.celebrantName}" could not be sent to ${data.email}:`,
      error instanceof Error ? error.message : error
    );
  }
}

export async function sendFestivalEmail(data: { email: string } & FestivalEmailData): Promise<void> {
  if (!data.email) return;

  try {
    const { subject, html, text } = await branded(() => renderFestivalEmail(data));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(`[email] Festival greeting (${data.festivalName}) could not be sent to ${data.email}:`, error instanceof Error ? error.message : error);
  }
}

export async function sendAdminExpenseNoticeEmail(data: { email: string } & AdminExpenseNoticeEmailData): Promise<void> {
  if (!data.email) return;

  try {
    const { subject, html, text } = await branded(() => renderAdminExpenseNoticeEmail(data));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(
      `[email] Admin expense notice (${data.action}) for batch "${data.expenseType}" could not be sent to ${data.email}:`,
      error instanceof Error ? error.message : error
    );
  }
}

// The Accounts Payment Queue's one notice to whoever raised the payable.
// urlPath differs per source (a reimbursement sheet, a BOM request and a
// travel request each have their own page), so the caller supplies it the
// same way the procurement sender above does.
export async function sendAccountsPaymentDoneEmail(
  data: { email: string; urlPath: string } & Omit<AccountsPaymentDoneEmailData, 'url'>
): Promise<void> {
  if (!data.email) return;

  try {
    const appUrl = resolveAppUrl();
    const url = appUrl ? `${appUrl}${data.urlPath}` : data.urlPath;
    const { subject, html, text } = await branded(() => renderAccountsPaymentDoneEmail({ ...data, url }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(
      `[email] Payment-done notice for "${data.description}" could not be sent to ${data.email}:`,
      error instanceof Error ? error.message : error
    );
  }
}

// Links to the recipient's "Assigned To Me" view of Lead Capture — there is
// no per-lead page, and that filter puts the handed-over lead in front of
// them (see components/LeadsView.tsx's ?filter=assigned-to-me).
export async function sendLeadHandoverEmail(data: { email: string } & Omit<LeadHandoverEmailData, 'leadsUrl'>): Promise<void> {
  if (!data.email) return;

  try {
    const appUrl = resolveAppUrl();
    const leadsUrl = appUrl ? `${appUrl}/leads?filter=assigned-to-me` : '/leads?filter=assigned-to-me';
    const { subject, html, text } = await branded(() => renderLeadHandoverEmail({ ...data, leadsUrl }));
    await sendEmail({ to: data.email, subject, html, text });
  } catch (error) {
    console.error(`[email] Lead was handed over to ${data.name} but the notification email could not be sent:`, error instanceof Error ? error.message : error);
  }
}

// Daily Report Management. One function for all seven of the module's mails
// (see DailyReportEmailKind) rather than seven near-identical wrappers —
// they differ only in their content, which the template already
// discriminates on, and the send/log/never-throw behaviour is identical.
//
// Returns a boolean instead of void, unlike most functions in this file,
// because the scheduler records delivery status per recipient in its own
// notification ledger and the admin page surfaces it: "we tried and SES
// refused" has to be distinguishable from "nobody was due a reminder".
// Still never throws — a mail failure must not abort a sweep that has more
// people to process.
export async function sendDailyReportEmail(to: string, data: DailyReportEmailData): Promise<boolean> {
  if (!to) return false;
  try {
    const { subject, html, text } = await branded(() => renderDailyReportEmail(data));
    await sendEmail({ to, subject, html, text });
    return true;
  } catch (error) {
    console.error(
      `[email] Daily Report "${data.kind}" notification to ${to} for ${data.reportDate} could not be sent:`,
      error instanceof Error ? error.message : error
    );
    return false;
  }
}

/** Absolute URL for a Daily Report page, for use in an email body. */
export function dailyReportUrl(path: string): string {
  const base = resolveAppUrl();
  return base ? `${base}${path}` : path;
}

// 1st-of-month recap to a Back Office manager — one recipient per call, same
// as every other sender here (the cron route loops over however many
// managers Department Master lists). Never throws, same reason as every
// other sender in this file.
export async function sendBackOfficeMonthlySummaryEmail(
  data: { email: string } & Omit<BackOfficeMonthlySummaryEmailData, 'dashboardUrl'>
): Promise<boolean> {
  if (!data.email) return false;
  try {
    const appUrl = resolveAppUrl();
    const dashboardUrl = appUrl ? `${appUrl}/backoffice` : '/backoffice';
    const { subject, html, text } = await branded(() => renderBackOfficeMonthlySummaryEmail({ ...data, dashboardUrl }));
    await sendEmail({ to: data.email, subject, html, text });
    return true;
  } catch (error) {
    console.error(
      `[email] Back Office monthly summary for ${data.monthLabel} could not be sent to ${data.email}:`,
      error instanceof Error ? error.message : error
    );
    return false;
  }
}

// 1st-of-month Daily Report recap — one recipient per call (the cron route
// loops over department managers, plus the single all-departments brief
// recipient). Never throws, same reason as every other sender in this file.
export async function sendDailyReportMonthlySummaryEmail(
  data: { email: string } & Omit<DailyReportMonthlySummaryEmailData, 'dashboardUrl'>
): Promise<boolean> {
  if (!data.email) return false;
  try {
    const appUrl = resolveAppUrl();
    const dashboardUrl = appUrl ? `${appUrl}/daily-reports?tab=team` : '/daily-reports?tab=team';
    const { subject, html, text } = await branded(() => renderDailyReportMonthlySummaryEmail({ ...data, dashboardUrl }));
    await sendEmail({ to: data.email, subject, html, text });
    return true;
  } catch (error) {
    console.error(
      `[email] Daily Report monthly summary for ${data.monthLabel} could not be sent to ${data.email}:`,
      error instanceof Error ? error.message : error
    );
    return false;
  }
}


// HR → Hiring candidate emails (lib/hiring/notify.ts). Unlike the senders
// above it reports what happened instead of only logging it, because every
// candidate email is recorded in hiring_emails: 'skipped' when this
// deployment does not send mail (APP_ENV=development, or SES not
// configured), 'failed' with the reason when SES refused it. Never throws.
export async function sendHiringCandidateEmail(
  data: { email: string } & HiringCandidateEmailData
): Promise<{ status: 'sent' | 'skipped' | 'failed'; subject: string; error: string }> {
  let subject = '';
  try {
    const rendered = await branded(() => renderHiringCandidateEmail(data));
    subject = rendered.subject;
    if (!data.email) return { status: 'skipped', subject, error: 'The candidate has no email address.' };
    if (isEmailSuppressed()) return { status: 'skipped', subject, error: 'Email sending is switched off on this deployment (APP_ENV=development).' };
    if (!isEmailConfigured()) return { status: 'skipped', subject, error: 'Email is not configured (AWS SES settings are missing).' };
    await sendEmail({ to: data.email, subject: rendered.subject, html: rendered.html, text: rendered.text });
    return { status: 'sent', subject, error: '' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[email] Hiring ${data.kind} email could not be sent:`, message);
    return { status: 'failed', subject, error: message.slice(0, 500) };
  }
}
