import { BRAND } from '@/lib/branding';
import { escapeHtml, renderButton, renderEmailShell, renderInfoBox, RenderedEmail } from './layout';

export interface PlatformNotificationEmailData {
  title: string;
  body: string;
  details?: [string, string][];
  /** Full address of the page, only for a reader who can sign in to the Platform. */
  url?: string;
}

/** To an address on Platform → Notifications → Emails (lib/platform/notifications.ts). */
export function renderPlatformNotificationEmail(data: PlatformNotificationEmailData): RenderedEmail {
  const rows = (data.details ?? []).filter(([, v]) => v);
  const why = 'You get this email because your address is on the MatrixIQ Platform notification list. The list is for emails only and gives no access to the Platform. To stop these emails, ask the MatrixIQ team to remove your address.';
  const table = rows
    .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#64748b;white-space:nowrap;vertical-align:top">${escapeHtml(k)}</td><td style="padding:4px 0;color:#0f172a">${escapeHtml(v).replace(/\n/g, '<br>')}</td></tr>`)
    .join('');
  const html = `
                <p style="margin:0 0 12px; font-size:18px; color:#111827; font-weight:bold;">${escapeHtml(data.title)}</p>
                <p style="margin:0 0 20px; font-size:15px; color:#111827; line-height:1.5;">${escapeHtml(data.body)}</p>
                ${table ? renderInfoBox(`<table style="border-collapse:collapse;font-size:14px">${table}</table>`) : ''}
                ${data.url ? renderButton(data.url, 'Open in Platform', BRAND.accentColor) : ''}
                <p style="margin:24px 0 0; font-size:12px; color:#6b7280; line-height:1.5;">${escapeHtml(why)}</p>`;
  const text = [data.title, '', data.body, ...(rows.length ? ['', ...rows.map(([k, v]) => `${k}: ${v}`)] : []), ...(data.url ? ['', `Open in Platform: ${data.url}`] : []), '', why].join('\n');
  // A subject is one line.
  const subject = data.title.replace(/\s+/g, ' ').trim();
  return { subject, html: renderEmailShell(subject, html), text };
}
