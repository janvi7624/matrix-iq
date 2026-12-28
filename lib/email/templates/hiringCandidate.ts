import { emailCompanyName, escapeHtml, renderEmailShell, renderInfoBox, renderQuoteBox, RenderedEmail } from './layout';

// HR → Hiring: the emails a candidate receives. Each is triggered by a
// specific event — the application itself (confirmation), or an HR user's
// own action (shortlist, interview invitation, selection, rejection); the AI
// analysis never sends anything.

export type HiringCandidateEmailKind = 'application_received' | 'shortlisted' | 'interview_invitation' | 'selected' | 'rejected';

export interface HiringCandidateEmailData {
  kind: HiringCandidateEmailKind;
  firstName: string;
  jobTitle: string;
  jobCode: string;
  /** HR's optional personal message, added to the standard text. */
  message?: string;
  interview?: {
    round: string;
    when: string; // already formatted for the reader (IST)
    durationMinutes: number;
    mode: string;
    location: string;
    instructions: string;
  };
}

const ACCENT: Record<HiringCandidateEmailKind, string> = {
  application_received: '#2563eb',
  shortlisted: '#7c3aed',
  interview_invitation: '#0891b2',
  selected: '#16a34a',
  rejected: '#475569'
};

function paragraphs(lines: string[]): string {
  return lines.map((l) => `<p style="margin:0 0 14px; font-size:15px; color:#374151; line-height:1.6;">${escapeHtml(l)}</p>`).join('');
}

function messageBox(message: string | undefined, accent: string): string {
  if (!message?.trim()) return '';
  return renderQuoteBox(
    `<p style="margin:0; font-size:14px; color:#374151; line-height:1.6; white-space:pre-line;">${escapeHtml(message.trim())}</p>`,
    accent
  );
}

export function renderHiringCandidateEmail(data: HiringCandidateEmailData): RenderedEmail {
  const company = emailCompanyName();
  const role = `${data.jobTitle} (${data.jobCode})`;
  const accent = ACCENT[data.kind];
  let subject = '';
  let lines: string[] = [];
  let extraHtml = '';
  let extraText = '';

  switch (data.kind) {
    case 'application_received':
      subject = `We received your application — ${data.jobTitle}`;
      lines = [
        `Hello ${data.firstName},`,
        `Thank you for applying for ${role} at ${company}. Your application and resume have reached our hiring team.`,
        'Our team reviews every application. If your profile matches the role, we will contact you about the next steps. There is no need to apply again for this position.'
      ];
      break;
    case 'shortlisted':
      subject = `You have been shortlisted — ${data.jobTitle}`;
      lines = [
        `Hello ${data.firstName},`,
        `Good news: your application for ${role} at ${company} has been shortlisted.`,
        'Our hiring team will be in touch shortly with the next steps, which may include an interview.'
      ];
      break;
    case 'interview_invitation': {
      subject = `Interview invitation — ${data.jobTitle}`;
      lines = [`Hello ${data.firstName},`, `We would like to invite you to an interview for ${role} at ${company}.`];
      const iv = data.interview;
      if (iv) {
        const rows: [string, string][] = [
          ['Round', iv.round],
          ['When', `${iv.when} (${iv.durationMinutes} minutes)`],
          ['Format', iv.mode],
          ...(iv.location ? ([[iv.mode === 'Video call' ? 'Link' : 'Where', iv.location]] as [string, string][]) : [])
        ];
        extraHtml = renderInfoBox(
          rows.map(([k, v]) => `<p style="margin:0 0 6px; font-size:14px; color:#111827;"><strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}</p>`).join('') +
            (iv.instructions ? `<p style="margin:10px 0 0; font-size:13px; color:#4b5563; white-space:pre-line;">${escapeHtml(iv.instructions)}</p>` : '')
        );
        extraText = [...rows.map(([k, v]) => `${k}: ${v}`), iv.instructions].filter(Boolean).join('\n');
      }
      lines.push('If this time does not work for you, please reply to the recruiter who contacted you so we can find another slot.');
      break;
    }
    case 'selected':
      subject = `Congratulations — ${data.jobTitle}`;
      lines = [
        `Hello ${data.firstName},`,
        `We are delighted to let you know that you have been selected for ${role} at ${company}.`,
        'Our HR team will contact you with the offer details and the next steps.'
      ];
      break;
    case 'rejected':
      subject = `Your application for ${data.jobTitle}`;
      lines = [
        `Hello ${data.firstName},`,
        `Thank you for your interest in ${role} at ${company} and for the time you spent on your application.`,
        'After careful consideration, we have decided not to move forward with your application for this role. We will keep your details on file and encourage you to apply for future openings that match your profile.',
        'We wish you every success in your search.'
      ];
      break;
  }

  const bodyHtml = `
                ${paragraphs(lines)}
                ${extraHtml}
                ${messageBox(data.message, accent)}`;
  const text = [...lines, extraText, data.message?.trim() || '', '', 'Regards,', `${company} Hiring Team`].filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n\n');
  return { subject, html: renderEmailShell(subject, bodyHtml, undefined, accent), text };
}
