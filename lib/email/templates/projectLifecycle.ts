import { BRAND } from '@/lib/branding';
import { escapeHtml, renderButton, renderEmailShell, renderInfoBox, RenderedEmail } from './layout';

export type ProjectLifecycleEvent =
  | 'assigned'
  | 'status_changed'
  | 'tms_status_changed'
  | 'handover_requested'
  | 'handover_approved'
  | 'handover_rejected'
  | 'handover_cancelled'
  | 'technical_requested'
  | 'technical_approved'
  | 'technical_declined'
  | 'sales_assigned'
  | 'mentor_approval_pending';

export interface ProjectLifecycleEmailData {
  name: string;
  event: ProjectLifecycleEvent;
  projectLabel: string;
  // Free-text context, meaning depends on the event — e.g. "Status: Won",
  // "Requested by <name>", "Reason: <remarks>". Each line (split on \n)
  // renders as its own paragraph.
  detail?: string;
  projectUrl: string;
}

const EVENT_COPY: Record<ProjectLifecycleEvent, { subject: string; intro: (projectLabel: string) => string; accentColor: string; buttonLabel?: string }> = {
  assigned: {
    subject: 'A Project Was Assigned to You',
    intro: (label) => `You have been assigned as the technical lead on "${label}".`,
    accentColor: '#2563eb'
  },
  status_changed: {
    subject: 'Project Status Updated',
    intro: (label) => `The status of "${label}" has changed.`,
    accentColor: '#2563eb'
  },
  tms_status_changed: {
    subject: 'Project Status Updated',
    intro: (label) => `The status of "${label}" has changed.`,
    accentColor: '#2563eb'
  },
  handover_requested: {
    subject: 'Project Handover Request',
    intro: (label) => `Someone wants to hand over "${label}" to you.`,
    accentColor: '#2563eb'
  },
  handover_approved: {
    subject: 'Project Handover Approved',
    intro: (label) => `Your handover request for "${label}" was accepted.`,
    accentColor: '#16a34a'
  },
  handover_rejected: {
    subject: 'Project Handover Declined',
    intro: (label) => `Your handover request for "${label}" was declined.`,
    accentColor: '#dc2626'
  },
  handover_cancelled: {
    subject: 'Project Handover Request Cancelled',
    intro: (label) => `A pending handover request for "${label}" was cancelled by the sender.`,
    accentColor: '#6b7280'
  },
  // Sent to the requested engineer and their department manager(s) — the
  // assignment only happens once one of them approves.
  technical_requested: {
    subject: 'Approval Needed — Technical Person Request',
    intro: (label) => `A technical person has been requested for "${label}". Nothing is assigned until this is approved — please approve or decline it on the project page.`,
    accentColor: '#d97706',
    buttonLabel: 'Review Request'
  },
  technical_approved: {
    subject: 'Technical Person Approved',
    intro: (label) => `Your technical person request for "${label}" was approved.`,
    accentColor: '#16a34a'
  },
  technical_declined: {
    subject: 'Technical Person Request Declined',
    intro: (label) => `Your technical person request for "${label}" was declined. Nobody has been assigned.`,
    accentColor: '#dc2626'
  },
  // A project handed to this person as its sales owner — by an admin, or by
  // the technical person who created it (lib/projectSalesOwner.ts).
  sales_assigned: {
    subject: 'A Project Was Assigned to You (Sales)',
    intro: (label) => `You are now the sales person for "${label}" — it's in your project pipeline.`,
    accentColor: '#2563eb'
  },
  // The Project Lead / Mentor approval gate. Sent to the lead when someone
  // on the project nudges them, and to the lead's own reminder.
  mentor_approval_pending: {
    subject: 'Approval Needed — Project Lead / Mentor',
    intro: (label) =>
      `"${label}" is waiting for your approval as its Project Lead / Mentor. Until you approve it, the project cannot be closed as won or lost, or put on hold.`,
    accentColor: '#d97706',
    buttonLabel: 'Review Project'
  }
};

export function renderProjectLifecycleEmail(data: ProjectLifecycleEmailData): RenderedEmail {
  const appName = BRAND.appName;
  const copy = EVENT_COPY[data.event];
  const subject = `${copy.subject} — ${data.projectLabel}`;
  const intro = copy.intro(data.projectLabel);

  const text = [
    `Hello ${data.name},`,
    '',
    intro,
    '',
    ...(data.detail ? [data.detail, ''] : []),
    `View project: ${data.projectUrl}`,
    '',
    'Regards,',
    `${appName} Team`
  ].join('\n');

  const bodyHtml = `
                <p style="margin:0 0 16px; font-size:15px; color:#111827;">Hello ${escapeHtml(data.name)},</p>
                <p style="margin:0 0 24px; font-size:15px; color:#374151; line-height:1.5;">${escapeHtml(intro)}</p>
                ${data.detail ? renderInfoBox(data.detail.split('\n').map((line) => `<p style="margin:0 0 6px; font-size:14px; color:#111827;">${escapeHtml(line)}</p>`).join('')) : ''}
                ${renderButton(data.projectUrl, copy.buttonLabel || 'View Project', copy.accentColor)}`;

  return { subject, html: renderEmailShell(subject, bodyHtml), text };
}
