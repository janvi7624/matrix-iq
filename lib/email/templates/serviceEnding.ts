import { BRAND } from '@/lib/branding';
import { escapeHtml, renderButton, renderEmailShell, renderWarningBox, RenderedEmail } from './layout';

export interface ServiceEndingEmailData {
  organizationName: string;
  title: string;
  body: string;
  loginUrl: string;
}

/** To an organization's admins: its trial or subscription ended (lib/platform/serviceEndSweep.ts). */
export function renderServiceEndingEmail(data: ServiceEndingEmailData): RenderedEmail {
  const subject = `${data.title} (${data.organizationName})`;
  const text = ['Hello,', '', `${data.title}.`, '', data.body, '', `Sign in: ${data.loginUrl}`].join('\n');
  const bodyHtml = `
                <p style="margin:0 0 16px; font-size:15px; color:#111827;">Hello,</p>
                <p style="margin:0 0 16px; font-size:15px; color:#111827; font-weight:bold;">${escapeHtml(data.title)}</p>
                ${renderWarningBox(escapeHtml(data.body), BRAND.accentColor)}
                ${renderButton(data.loginUrl, `Open ${BRAND.appName}`, BRAND.accentColor)}`;
  return { subject, html: renderEmailShell(subject, bodyHtml), text };
}
