import { listTeam } from './platform/team';
import { createQuoteRequest, type NewQuoteRequest, type QuoteRequestRow } from './platform/quoteRequestStore';
import { sendEmail } from './email/emailService';
import { escapeHtml, renderEmailShell, renderHeadline, renderInfoBox } from './email/templates/layout';
import { SITE } from './landingContent';

// Public "Request a quotation" (from /pricing) → platform_quote_requests, at
// the Platform level: the visitor belongs to no organization yet, so the
// request is NOT a lead in any organization's CRM. Every request is its own
// row (never merged). Platform owners, admins and billing get an email; the
// visitor gets a confirmation. Emails are fire-and-forget: the request is
// already saved, and a mail failure must not fail the visitor's submission.

const NOTIFY_ROLES = new Set(['owner', 'admin', 'billing']);

function appUrl(path: string): string {
  const base = (process.env.APP_URL || '').replace(/\/+$/, '');
  return base ? `${base}${path}` : path;
}

export async function ingestQuoteRequest(input: NewQuoteRequest): Promise<QuoteRequestRow> {
  const row = await createQuoteRequest(input);
  void sendQuoteRequestEmails(row).catch((error) =>
    console.error('[quote-request] email failed:', error instanceof Error ? error.message : error)
  );
  return row;
}

async function sendQuoteRequestEmails(row: QuoteRequestRow) {
  const team = await listTeam().catch(() => []);
  const staff = team.filter((m) => m.status === 'active' && NOTIFY_ROLES.has(m.platform_role) && m.email).map((m) => m.email);

  const rows: [string, string][] = [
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
  const table = rows
    .filter(([, v]) => v)
    .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#64748b;white-space:nowrap;vertical-align:top">${escapeHtml(k)}</td><td style="padding:4px 0;color:#0f172a">${escapeHtml(v).replace(/\n/g, '<br>')}</td></tr>`)
    .join('');
  const link = appUrl(`/platform/plans/requests/${row.id}`);

  if (staff.length) {
    const subject = `New MatrixIQ quotation request — ${row.company}`;
    await sendEmail({
      to: staff,
      subject,
      html: renderEmailShell(
        subject,
        `${renderHeadline('New quotation request')}<p>A visitor asked for a quotation from the pricing page. It is in <strong>Platform → Plans → Quotation requests</strong>.</p>${renderInfoBox(`<table style="border-collapse:collapse;font-size:14px">${table}</table>`)}<p><a href="${escapeHtml(link)}">Open the request</a></p>`
      ),
      text: `${rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${link}`
    });
  }

  const subject = 'Thanks — your MatrixIQ quotation request is in';
  await sendEmail({
    to: row.email,
    subject,
    html: renderEmailShell(
      subject,
      `${renderHeadline(`Thank you, ${escapeHtml(row.name.split(' ')[0] || row.name)}!`)}<p>We have received your request for a MatrixIQ quotation (${escapeHtml(row.summary.planName)}). We will send it to you shortly.</p><p>Need us sooner? Call <a href="${SITE.phoneHref}">${SITE.phoneDisplay}</a> or write to <a href="mailto:${SITE.email}">${SITE.email}</a>.</p><p>— Team MatrixIQ, ${SITE.company}</p>`
    ),
    text: `Thank you, ${row.name}! We have received your request for a MatrixIQ quotation (${row.summary.planName}) and will send it to you shortly.\n\nCall ${SITE.phoneDisplay} or write to ${SITE.email}.\n\n— Team MatrixIQ, ${SITE.company}`
  });
}
