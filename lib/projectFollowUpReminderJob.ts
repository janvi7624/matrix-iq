import { Op } from 'sequelize';
import { db, sequelize } from './db';
import { sqlOrgId } from './tenant/scoping';
import { logAudit } from './auditLogStore';
import { notifyUsers } from './notificationStore';
import { sendEmail } from './email/emailService';
import { BRAND } from './branding';
import { escapeHtml, renderButton, renderEmailShell, renderHeadline, renderInfoBox, withEmailBranding } from './email/templates/layout';
import { safeCurrentOrgBranding } from './safeOrgBranding';
import { istClock } from './dailyReportTime';
import { STAGE_LABEL } from './projectStages';
import type { ProjectStage } from './types';
import { FOLLOW_UP_IDLE_DAYS, latestActivity, planFollowUpReminders } from './projectFollowUpReminder';

// Deal follow-up reminder — emails a project's SALES PERSON (its owner,
// projects.created_by; see lib/projectSalesOwner.ts) when one of their open
// deals has had no update for 7 days: "7 days have passed — please follow up
// or update the deal in the CRM". Managers are not copied.
//
// One digest mail per sales person per day listing every due deal, plus an
// in-app notification. A deal is reminded again only after another 7 idle
// days (day 7, 14, 21 …), and drops out as soon as anyone edits it, adds a
// timeline entry or a note.
//
// Runs from the in-app sweep (lib/dailyReportAutoSweep.ts) at its 10:00 IST
// wake-up or later. Each reminded deal is claimed through an audit_logs row
// BEFORE the mail goes out, so an overlapping wake-up or a second instance
// cannot mail it twice — and those same rows are the "reminded within the
// last 7 days" record, so no migration is needed.

const SEND_FROM = '10:00';
const CLAIM_ACTION = 'Deal follow-up reminder sent';
const DAY_MS = 24 * 60 * 60 * 1000;

function appUrl(path: string): string {
  const base = (process.env.APP_URL || '').replace(/\/+$/, '');
  return `${base}${path}`;
}

interface OpenDeal {
  id: string;
  status: string;
  ownerId: string | null;
  lastActivity: Date;
  name: string;
  client: string;
  stage: string;
}

async function maxAtByProject(table: 'project_timeline_events' | 'project_notes', ids: string[]): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  if (!ids.length) return out;
  const orgId = await sqlOrgId('project follow-up last activity');
  const rows = (await sequelize.query(`SELECT project_id, MAX("at") AS last_at FROM ${table} WHERE organization_id = :orgId AND project_id IN (:ids) GROUP BY project_id`, {
    replacements: { orgId, ids },
    type: 'SELECT'
  })) as { project_id: string; last_at: string | Date | null }[];
  for (const r of rows) if (r.last_at) out.set(r.project_id, new Date(r.last_at));
  return out;
}

async function loadOpenDeals(): Promise<OpenDeal[]> {
  const rows = await db.Project.findAll({
    where: { status: { [Op.in]: ['active', 'on_hold'] }, stage: { [Op.notIn]: ['closed_lost', 'completed'] } } as never,
    attributes: ['id', 'status', 'created_by', 'created_at', 'updated_at', 'project_name', 'client_name', 'company', 'stage']
  });
  const ids = rows.map((r) => r.get('id') as string);
  const [timeline, notes] = await Promise.all([maxAtByProject('project_timeline_events', ids), maxAtByProject('project_notes', ids)]);
  return rows.map((r) => {
    const id = r.get('id') as string;
    const created = new Date(r.get('created_at') as string);
    const company = (r.get('company') as string) || '';
    const clientName = (r.get('client_name') as string) || '';
    return {
      id,
      status: r.get('status') as string,
      ownerId: (r.get('created_by') as string) || null,
      lastActivity: latestActivity(created, r.get('updated_at') as string, timeline.get(id), notes.get(id)),
      name: (r.get('project_name') as string) || company || clientName || 'Untitled deal',
      client: [clientName, company].filter(Boolean).join(' · '),
      stage: STAGE_LABEL[r.get('stage') as ProjectStage] || (r.get('stage') as string) || ''
    };
  });
}

async function remindedWithinWindow(now: Date): Promise<Set<string>> {
  const since = new Date(now.getTime() - FOLLOW_UP_IDLE_DAYS * DAY_MS + 60 * 60 * 1000); // an hour's slack for sweep timing
  const rows = await db.AuditLog.findAll({
    where: { entity_type: 'project', action: CLAIM_ACTION, at: { [Op.gte]: since } } as never,
    attributes: ['entity_id']
  });
  return new Set(rows.map((r) => r.get('entity_id') as string));
}

function renderDigest(name: string, deals: { deal: OpenDeal; idleDays: number }[]): { subject: string; html: string; text: string } {
  const count = deals.length;
  const subject = `Follow-up reminder: ${count} deal${count === 1 ? '' : 's'} with no update for ${FOLLOW_UP_IDLE_DAYS}+ days`;
  const rows = deals
    .map(({ deal, idleDays }) => {
      const link = appUrl(`/projects/${deal.id}`);
      return `<tr>
        <td style="padding:10px 12px; border-bottom:1px solid #e5e7eb; font-size:14px;">
          <a href="${escapeHtml(link)}" style="color:#111827; font-weight:700; text-decoration:none;">${escapeHtml(deal.name)}</a>
          ${deal.client ? `<div style="color:#6b7280; font-size:12.5px; margin-top:2px;">${escapeHtml(deal.client)}</div>` : ''}
        </td>
        <td style="padding:10px 12px; border-bottom:1px solid #e5e7eb; font-size:13px; color:#374151; white-space:nowrap;">${escapeHtml(deal.stage)}</td>
        <td style="padding:10px 12px; border-bottom:1px solid #e5e7eb; font-size:13px; color:#b91c1c; font-weight:700; white-space:nowrap; text-align:right;">${idleDays} days</td>
      </tr>`;
    })
    .join('');
  const table = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb; border-radius:6px; border-collapse:separate; margin:0 0 24px;">
      <tr style="background-color:#f9fafb;">
        <th align="left" style="padding:9px 12px; font-size:12px; color:#6b7280; text-transform:uppercase; letter-spacing:0.04em;">Deal</th>
        <th align="left" style="padding:9px 12px; font-size:12px; color:#6b7280; text-transform:uppercase; letter-spacing:0.04em;">Stage</th>
        <th align="right" style="padding:9px 12px; font-size:12px; color:#6b7280; text-transform:uppercase; letter-spacing:0.04em;">No update for</th>
      </tr>
      ${rows}
    </table>`;
  const html = renderEmailShell(
    subject,
    `${renderHeadline('Time to follow up')}` +
      `<p style="font-size:15px; color:#374151; line-height:1.6;">Hello ${escapeHtml(name || 'there')},</p>` +
      renderInfoBox(
        `<p style="margin:0; font-size:15px; color:#111827; line-height:1.6;"><strong>${FOLLOW_UP_IDLE_DAYS} days have passed</strong> since the last update on ${count === 1 ? 'this deal' : `these ${count} deals`}. Please take a follow-up with the client, or update the deal in the CRM.</p>`
      ) +
      table +
      renderButton(appUrl('/projects'), 'Open Project Dashboard', BRAND.accentColor) +
      `<p style="margin:20px 0 0; font-size:12.5px; color:#6b7280; line-height:1.6;">Any update — a remark, a stage change, a note — clears the reminder. Deals still without an update are reminded again every ${FOLLOW_UP_IDLE_DAYS} days.</p>`
  );
  const text =
    `Hello ${name || 'there'},\n\n${FOLLOW_UP_IDLE_DAYS} days have passed since the last update on the following deal(s). Please take a follow-up or update the deal in the CRM.\n\n` +
    deals.map(({ deal, idleDays }) => `- ${deal.name}${deal.client ? ` (${deal.client})` : ''} — ${deal.stage} — no update for ${idleDays} days: ${appUrl(`/projects/${deal.id}`)}`).join('\n') +
    `\n\nProject Dashboard: ${appUrl('/projects')}`;
  return { subject, html, text };
}

/** The daily pass. Safe to call on every sweep wake-up. */
export async function runProjectFollowUpReminders(now = new Date()): Promise<{ people: number; deals: number }> {
  if (istClock(now) < SEND_FROM) return { people: 0, deals: 0 };

  const [deals, reminded] = await Promise.all([loadOpenDeals(), remindedWithinWindow(now)]);
  const plan = planFollowUpReminders(deals, reminded, now);
  if (!plan.size) return { people: 0, deals: 0 };

  const owners = await db.User.findAll({
    where: { id: [...plan.keys()] } as never,
    attributes: ['id', 'username', 'email', 'name', 'status']
  });

  let people = 0;
  let mailed = 0;
  // The organization this sweep runs for (one lookup, not per person).
  const branding = await safeCurrentOrgBranding();
  for (const owner of owners) {
    if (owner.get('status') === 'inactive') continue;
    const due = plan.get(owner.get('id') as string);
    if (!due?.length) continue;
    const username = owner.get('username') as string;
    const name = (owner.get('name') as string) || username;
    const email = (owner.get('email') as string) || '';

    // Claim first, so an overlapping wake-up cannot double-mail.
    for (const { project, idleDays } of due) {
      await logAudit({
        by: 'system',
        role: 'system',
        entityType: 'project',
        entityId: project.id,
        action: CLAIM_ACTION,
        previousStatus: '',
        newStatus: '',
        remarks: `No update for ${idleDays} days — reminded ${username}`
      });
    }

    const digest = withEmailBranding(branding, () => renderDigest(name, due.map(({ project, idleDays }) => ({ deal: project, idleDays }))));
    try {
      if (email) await sendEmail({ to: [email], subject: digest.subject, html: digest.html, text: digest.text });
    } catch (error) {
      console.error(`[deal-follow-up] email to ${username} failed`, error);
    }
    await notifyUsers([username], {
      title: `Follow up: ${due.length} deal${due.length === 1 ? '' : 's'} with no update for ${FOLLOW_UP_IDLE_DAYS}+ days`,
      body: due.slice(0, 5).map(({ project, idleDays }) => `${project.name} (${idleDays} days)`).join(', ') + (due.length > 5 ? ` and ${due.length - 5} more` : ''),
      type: 'project_follow_up',
      entityType: 'project',
      entityId: due[0].project.id
    });
    people += 1;
    mailed += due.length;
  }
  return { people, deals: mailed };
}
