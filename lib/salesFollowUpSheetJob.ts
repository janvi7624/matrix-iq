import { db } from './db';
import { logAudit } from './auditLogStore';
import { notifyUsers } from './notificationStore';
import { sendEmail } from './email/emailService';
import { BRAND } from './branding';
import { escapeHtml, renderButton, renderEmailShell, renderHeadline, renderInfoBox, withEmailBranding } from './email/templates/layout';
import { safeCurrentOrgBranding } from './safeOrgBranding';
import { istClock, istDate } from './dailyReportTime';
import { buildFollowUpSheet, FollowUpSheet, listSalesTeam, sheetItemCount } from './salesFollowUpSheet';

// The Sales "Everyday Follow-up Sheet" email — every morning, each member of
// the Sales departments gets their checklist for the day (lib/salesFollowUpSheet.ts)
// with a button to the sheet at /follow-ups, where the follow-up feedback is
// filled in line by line. Sales only: nobody outside SALES_DEPARTMENTS is
// mailed. Nobody is mailed an empty checklist.
//
// Runs from the in-app sweep (lib/dailyReportAutoSweep.ts) at its 10:00 IST
// wake-up or later, once per person per IST date — claimed through an
// audit_logs row before sending, so a second wake-up or instance sends
// nothing.

const SEND_FROM = '10:00';
const CLAIM_ACTION = 'Follow-up sheet emailed';

function appUrl(path: string): string {
  const base = (process.env.APP_URL || '').replace(/\/+$/, '');
  return `${base}${path}`;
}

const inr = (n: number) => `Rs. ${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

function prettyDate(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  return d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function dueText(daysOverdue: number): string {
  return daysOverdue <= 0 ? 'Due today' : `${daysOverdue} day${daysOverdue === 1 ? '' : 's'} overdue`;
}

const TH = 'padding:8px 12px; font-size:11.5px; color:#6b7280; text-transform:uppercase; letter-spacing:0.04em; text-align:left;';
const TD = 'padding:10px 12px; border-top:1px solid #e5e7eb; font-size:13.5px; color:#111827; vertical-align:top;';
const SUB = 'color:#6b7280; font-size:12.5px; margin-top:2px;';
const BOX = 'checkbox';

function section(title: string, head: string[], rows: string[]): string {
  if (!rows.length) return '';
  return `<p style="margin:22px 0 8px; font-size:15px; font-weight:700; color:#111827;">${escapeHtml(title)} <span style="color:#6b7280; font-weight:400;">(${rows.length})</span></p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb; border-radius:6px; border-collapse:separate;">
      <tr style="background-color:#f9fafb;"><th style="${TH} width:28px;"></th>${head.map((h) => `<th style="${TH}">${escapeHtml(h)}</th>`).join('')}</tr>
      ${rows.join('')}
    </table>`;
}

function check(): string {
  // A visual checkbox; the real tick happens on the sheet.
  return `<td style="${TD} width:28px;"><span aria-label="${BOX}" style="display:inline-block; width:14px; height:14px; border:2px solid #9ca3af; border-radius:3px;"></span></td>`;
}

export function renderFollowUpSheetEmail(name: string, sheet: FollowUpSheet): { subject: string; html: string; text: string } {
  const total = sheetItemCount(sheet);
  const subject = `Today's follow-ups (${total}) — ${prettyDate(sheet.date)}`;
  const overdueStyle = (d: number) => (d > 0 ? 'color:#b91c1c; font-weight:700;' : 'color:#b45309; font-weight:700;');

  const dealRows = sheet.deals.map(
    (d) => `<tr>${check()}<td style="${TD}"><a href="${escapeHtml(appUrl(`/projects/${d.id}`))}" style="color:#111827; font-weight:700; text-decoration:none;">${escapeHtml(d.name)}</a>${d.client ? `<div style="${SUB}">${escapeHtml(d.client)}</div>` : ''}</td>
      <td style="${TD}">${escapeHtml(d.stage)}</td><td style="${TD} ${overdueStyle(d.daysOverdue)} white-space:nowrap;">${dueText(d.daysOverdue)}</td></tr>`
  );
  const callbackRows = sheet.callbacks.map(
    (c) => `<tr>${check()}<td style="${TD}"><strong>${escapeHtml(c.name)}</strong>${c.company ? `<div style="${SUB}">${escapeHtml(c.company)}</div>` : ''}${c.lastRemark ? `<div style="${SUB}">Last call: ${escapeHtml(c.lastRemark)}</div>` : ''}</td>
      <td style="${TD} white-space:nowrap;">${escapeHtml(c.phone || '-')}</td><td style="${TD} ${overdueStyle(c.daysOverdue)} white-space:nowrap;">${dueText(c.daysOverdue)}</td></tr>`
  );
  // Never-called leads: "waiting" is time since assignment, not an overdue
  // date, so they are always amber rather than red — nothing is late yet.
  const leadRows = sheet.leads.map(
    (l) => `<tr>${check()}<td style="${TD}"><strong>${escapeHtml(l.name)}</strong>${l.company ? `<div style="${SUB}">${escapeHtml(l.company)}</div>` : ''}${l.source ? `<div style="${SUB}">Source: ${escapeHtml(l.source)}</div>` : ''}</td>
      <td style="${TD} white-space:nowrap;">${escapeHtml(l.phone || '-')}</td><td style="${TD} color:#b45309; font-weight:700; white-space:nowrap;">${l.daysWaiting === 0 ? 'Assigned today' : `${l.daysWaiting} day${l.daysWaiting === 1 ? '' : 's'} waiting`}</td></tr>`
  );
  const quotationRows = sheet.quotations.map(
    (q) => `<tr>${check()}<td style="${TD}"><strong>${escapeHtml(q.number)}</strong>${q.client ? `<div style="${SUB}">${escapeHtml(q.client)}</div>` : ''}</td>
      <td style="${TD} white-space:nowrap;">${escapeHtml(inr(q.total))}</td><td style="${TD} color:#b91c1c; font-weight:700; white-space:nowrap;">${q.daysSince} days since ${q.lastFollowUp ? 'last follow-up' : 'sent'}</td></tr>`
  );

  const html = renderEmailShell(
    subject,
    `${renderHeadline("Today's Follow-up Sheet")}` +
      `<p style="font-size:15px; color:#374151; line-height:1.6;">Good morning ${escapeHtml(name || 'there')},</p>` +
      renderInfoBox(
        `<p style="margin:0; font-size:15px; color:#111827; line-height:1.6;">You have <strong>${total} follow-up${total === 1 ? '' : 's'}</strong> for ${escapeHtml(prettyDate(sheet.date))}. Please follow up with each one and fill in the follow-up feedback on your sheet.</p>`
      ) +
      section('Deals to follow up', ['Deal', 'Stage', 'Due'], dealRows) +
      section('Call-backs due', ['Lead', 'Phone', 'Due'], callbackRows) +
      section('New leads to call', ['Lead', 'Phone', 'Waiting'], leadRows) +
      section('Quotations awaiting a follow-up', ['Quotation', 'Value', 'Waiting'], quotationRows) +
      section('Interior designs needing action', ['Design', 'Client', 'Status'], (sheet.designs || []).map(
        (d) => `<tr>${check()}<td style="${TD}"><strong>${escapeHtml(d.name)}</strong>${d.note ? `<div style="${SUB}">Client: ${escapeHtml(d.note)}</div>` : ''}</td><td style="${TD}">${escapeHtml(d.client || '-')}</td><td style="${TD} color:#b91c1c; font-weight:700; white-space:nowrap;">${d.status === 'changes_requested' ? 'Changes requested' : `Shared ${d.daysSince} days, no reply`}</td></tr>`
      )) +
      `<div style="height:24px;"></div>` +
      renderButton(appUrl('/follow-ups'), 'Fill follow-up feedback', BRAND.accentColor) +
      `<p style="margin:20px 0 0; font-size:12.5px; color:#6b7280; line-height:1.6;">Each line on the sheet takes your feedback and the next follow-up date. You'll get a fresh sheet every morning while follow-ups are due.</p>`
  );

  const lines: string[] = [];
  if (sheet.deals.length) lines.push('DEALS', ...sheet.deals.map((d) => `[ ] ${d.name}${d.client ? ` (${d.client})` : ''} — ${d.stage} — ${dueText(d.daysOverdue)}`), '');
  if (sheet.callbacks.length) lines.push('CALL-BACKS', ...sheet.callbacks.map((c) => `[ ] ${c.name}${c.company ? ` (${c.company})` : ''} — ${c.phone || '-'} — ${dueText(c.daysOverdue)}`), '');
  if (sheet.leads.length) lines.push('NEW LEADS TO CALL', ...sheet.leads.map((l) => `[ ] ${l.name}${l.company ? ` (${l.company})` : ''} — ${l.phone || '-'} — ${l.daysWaiting === 0 ? 'assigned today' : `${l.daysWaiting} day(s) waiting`}`), '');
  if (sheet.quotations.length) lines.push('QUOTATIONS', ...sheet.quotations.map((q) => `[ ] ${q.number}${q.client ? ` (${q.client})` : ''} — ${inr(q.total)} — ${q.daysSince} days waiting`), '');
  if (sheet.designs?.length) lines.push('INTERIOR DESIGNS', ...sheet.designs.map((d) => `[ ] ${d.name}${d.client ? ` (${d.client})` : ''} — ${d.status === 'changes_requested' ? 'client asked for changes' : `shared ${d.daysSince} day(s) ago, no reply`}`), '');
  const text = `Good morning ${name || 'there'},\n\nYou have ${total} follow-up(s) for ${prettyDate(sheet.date)}. Please follow up and fill in the feedback on your sheet.\n\n${lines.join('\n')}\nFill follow-up feedback: ${appUrl('/follow-ups')}`;
  return { subject, html, text };
}

async function alreadySent(userId: string, date: string): Promise<boolean> {
  const row = await db.AuditLog.findOne({
    where: { entity_type: 'follow_up_sheet', entity_id: userId, action: CLAIM_ACTION, remarks: date } as never,
    attributes: ['id']
  });
  return !!row;
}

/** The daily pass. Safe to call on every sweep wake-up. */
export async function runSalesFollowUpSheets(now = new Date()): Promise<{ sent: number }> {
  if (istClock(now) < SEND_FROM) return { sent: 0 };
  const today = istDate(now);
  const team = await listSalesTeam();
  let sent = 0;
  // The organization this sweep runs for (one lookup, not per person).
  const branding = team.length ? await safeCurrentOrgBranding() : undefined;
  for (const person of team) {
    try {
      if (await alreadySent(person.id, today)) continue;
      const sheet = await buildFollowUpSheet(person, today, now);
      const count = sheetItemCount(sheet);
      if (!count) continue;
      // Claim first, so an overlapping wake-up cannot double-mail.
      await logAudit({ by: 'system', role: 'system', entityType: 'follow_up_sheet', entityId: person.id, action: CLAIM_ACTION, previousStatus: '', newStatus: '', remarks: today });
      if (person.email) {
        const mail = withEmailBranding(branding, () => renderFollowUpSheetEmail(person.name, sheet));
        await sendEmail({ to: [person.email], subject: mail.subject, html: mail.html, text: mail.text });
      }
      await notifyUsers([person.username], {
        title: `Today's follow-up sheet: ${count} follow-up${count === 1 ? '' : 's'}`,
        body: 'Open your Follow-up Sheet to fill in today’s follow-up feedback.',
        type: 'follow_up_sheet',
        entityType: 'follow_up_sheet',
        entityId: person.id
      });
      sent += 1;
    } catch (error) {
      console.error(`[follow-up-sheet] ${person.username} failed; continuing.`, error);
    }
  }
  return { sent };
}
