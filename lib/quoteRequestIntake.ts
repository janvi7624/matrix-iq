import { subscriptionNotice } from './platform/notificationRules';
import { notifyPlatform } from './platform/notifications';
import { listTeam } from './platform/team';
import { createQuoteRequest, type NewQuoteRequest, type QuoteRequestRow } from './platform/quoteRequestStore';
import { sendEmail } from './email/emailService';
import { escapeHtml, renderEmailShell, renderHeadline, renderInfoBox } from './email/templates/layout';
import { SITE } from './landingContent';

// Subscription requests (from /pricing, or from an organization's own admin) →
// platform_quote_requests, at the Platform level: NOT a lead in any
// organization's CRM. Every request is its own row (never merged). Platform owners, admins and billing get an email, and so
// does every address on Platform → Notifications → Emails; the sender gets a confirmation. Emails are fire-and-forget: the request is
// already saved, and a mail failure must not fail the submission.

const NOTIFY_ROLES = new Set(['owner', 'admin', 'billing']);

function appUrl(path: string): string {
  const base = (process.env.APP_URL || '').replace(/\/+$/, '');
  return base ? `${base}${path}` : path;
}

export async function ingestQuoteRequest(input: NewQuoteRequest): Promise<QuoteRequestRow> {
  const row = await createQuoteRequest(input);
  const team = await listTeam().catch(() => []);
  const staff = team.filter((m) => m.status === 'active' && NOTIFY_ROLES.has(m.platform_role) && m.email).map((m) => m.email);
  void sendQuoteRequestEmails(row, staff).catch((error) =>
    console.error('[quote-request] email failed:', error instanceof Error ? error.message : error)
  );
  await notifyPlatform(subscriptionNotice(row, requestRows(row)), staff);
  return row;
}

function requestRows(row: QuoteRequestRow): [string, string][] {
  return [
    ['Name', row.name],
    ['Company', row.company],
    ['Designation', row.designation],
    ['Mobile', row.mobile],
    ['Email', row.email],
    ['City', row.city],
    ['Industry', row.industry],
    ['Team size', row.team_size],
    ...row.summary.rows,
    ['Preferred date', row.preferred_date ?? ''],
    ['Message', row.message]
  ];
}

function rowsTable(rows: [string, string][]): string {
  return rows
    .filter(([, v]) => v)
    .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#64748b;white-space:nowrap;vertical-align:top">${escapeHtml(k)}</td><td style="padding:4px 0;color:#0f172a">${escapeHtml(v).replace(/\n/g, '<br>')}</td></tr>`)
    .join('');
}

async function sendQuoteRequestEmails(row: QuoteRequestRow, staff: string[]) {
  const rows = requestRows(row);
  const table = rowsTable(rows);
  const link = appUrl(`/platform/plans/requests/${row.id}`);

  if (staff.length) {
    const subject = `New MatrixIQ subscription request — ${row.company}`;
    await sendEmail({
      to: staff,
      subject,
      html: renderEmailShell(
        subject,
        `${renderHeadline('New subscription request')}<p>${row.source === 'organization' ? 'An organization asked to change its subscription.' : 'A visitor sent a customized subscription from the pricing page.'} It is in <strong>Platform → Subscription requests</strong>.</p>${renderInfoBox(`<table style="border-collapse:collapse;font-size:14px">${table}</table>`)}<p><a href="${escapeHtml(link)}">Open the request</a></p>`
      ),
      text: `${rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${link}`
    });
  }

  const subject = 'Thanks — your MatrixIQ subscription request is in';
  await sendEmail({
    to: row.email,
    subject,
    html: renderEmailShell(
      subject,
      `${renderHeadline(`Thank you, ${escapeHtml(row.name.split(' ')[0] || row.name)}!`)}<p>We have received your MatrixIQ subscription request. Our team will review it and contact you shortly. Nothing is charged until you confirm.</p>${renderInfoBox(`<table style="border-collapse:collapse;font-size:14px">${rowsTable(row.summary.rows)}</table>`)}<p>Need us sooner? Call <a href="${SITE.phoneHref}">${SITE.phoneDisplay}</a> or write to <a href="mailto:${SITE.email}">${SITE.email}</a>.</p><p>— Team MatrixIQ, ${SITE.company}</p>`
    ),
    text: `Thank you, ${row.name}! We have received your MatrixIQ subscription request and will contact you shortly. Nothing is charged until you confirm.\n\n${row.summary.rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nCall ${SITE.phoneDisplay} or write to ${SITE.email}.\n\n— Team MatrixIQ, ${SITE.company}`
  });
}
