import { escapeHtml, renderEmailShell } from '../email/templates/layout';

// Pure: the approved pitch as an email, with an unsubscribe footer.
export function renderPitchEmail(subject: string, body: string, unsubscribeUrl: string): { html: string; text: string } {
  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px; font-size:15px; color:#374151; line-height:1.6;">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
  const footer = unsubscribeUrl
    ? `<p style="margin:18px 0 0; font-size:12px; color:#9ca3af;">Not interested? <a href="${escapeHtml(unsubscribeUrl)}" style="color:#9ca3af;">Unsubscribe</a>.</p>`
    : '';
  return {
    html: renderEmailShell(subject, `${paragraphs}${footer}`),
    text: `${body}${unsubscribeUrl ? `\n\nUnsubscribe: ${unsubscribeUrl}` : ''}`
  };
}
