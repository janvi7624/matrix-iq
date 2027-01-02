import { addDays, formatIstDate } from '../dailyReportTime';
import type { ClientDecision, CustomizationRecord } from './customizationRules';
import type { QuoteRequestRow } from './quoteRequestStore';
import type { ServiceState } from './serviceLifecycle';
import { formatRupees } from './subscriptionPricing';

// What the Platform is told about, and in which words. Pure: saving and
// sending are in lib/platform/notifications.ts. Only things that come from
// outside the Platform team, or happen by themselves, are notified; what a
// teammate does is in the audit log.

export const NOTIFICATION_KINDS = ['subscription_request', 'customization_request', 'customization_message', 'customization_decision', 'service_ended', 'service_stopped'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Shown on the Emails tab: everything an address on the list receives. */
export const NOTIFICATION_KIND_LABEL: Record<NotificationKind, string> = {
  subscription_request: 'Someone asks for a subscription, from the website or from their organization',
  customization_request: 'An organization sends a customization request',
  customization_message: 'An organization writes a message or adds a file to its request',
  customization_decision: 'An organization approves or declines a proposal, or checks a delivery',
  service_ended: 'An organization’s trial or subscription ends',
  service_stopped: 'An organization’s service stops because it was not renewed'
};

export interface PlatformNotice {
  kind: NotificationKind;
  title: string;
  body: string;
  /** Path inside /platform. */
  link: string;
  organizationId: string | null;
  /** More lines for the email, which its reader may have no Platform page for. */
  details?: [string, string][];
}

export interface PlatformNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  link: string;
  createdAt: string;
  read: boolean;
}

export interface NotificationEmail {
  id: string;
  email: string;
  name: string;
  createdBy: string;
  createdAt: string;
}

const excerpt = (text: string, max = 300) => {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};

/* ------------------------------- the notices ------------------------------- */

export function subscriptionNotice(r: Pick<QuoteRequestRow, 'id' | 'name' | 'company' | 'organization_id' | 'source' | 'summary' | 'total_amount' | 'billing_cycle'>, details: [string, string][]): PlatformNotice {
  const price = r.total_amount === null ? '' : `, ${formatRupees(r.total_amount)} per ${r.billing_cycle === 'yearly' ? 'year' : 'month'} with GST`;
  const where = r.source === 'organization' ? 'Sent from inside their organization' : 'Sent from the pricing page';
  return {
    kind: 'subscription_request',
    title: `New subscription request from ${r.company}`,
    body: `${r.name} asked for ${r.summary.planName || 'a subscription'}${price}. ${where}.`,
    link: `/platform/plans/requests/${r.id}`,
    organizationId: r.organization_id,
    details
  };
}

const customizationLink = (r: CustomizationRecord, tab?: string) => `/platform/customizations/${r.id}${tab ? `?tab=${tab}` : ''}`;
/** The organization's name; old callers may not have it joined. */
const orgOf = (r: CustomizationRecord) => r.organizationName || 'The organization';

export function customizationRequestNotice(r: CustomizationRecord): PlatformNotice {
  const urgent = r.priority === 'urgent' || r.priority === 'high' ? ` Priority: ${r.priority}.` : '';
  return {
    kind: 'customization_request',
    title: `New customization request: ${r.title}`,
    body: `${orgOf(r)} sent ${r.number}.${urgent}`,
    link: customizationLink(r),
    organizationId: r.organizationId,
    details: [
      ['Organization', orgOf(r)],
      ['Request', r.number],
      ['Sent by', r.requestedBy],
      ['Category', r.category],
      ['What they need', excerpt(r.scope, 1500)]
    ]
  };
}

export function customizationMessageNotice(r: CustomizationRecord, from: string, message: string, fileName: string): PlatformNotice {
  const text = excerpt(message);
  return {
    kind: 'customization_message',
    title: text ? `New message on ${r.number}: ${r.title}` : `New file on ${r.number}: ${r.title}`,
    body: `${from}, ${orgOf(r)}: ${text || fileName}${text && fileName ? ` (with a file: ${fileName})` : ''}`,
    link: customizationLink(r, text ? 'messages' : 'files'),
    organizationId: r.organizationId
  };
}

/**
 * The files chosen on the "New request" form arrive one by one right after
 * the request itself, which was already announced: they are not news.
 */
export function isFirstFile(r: Pick<CustomizationRecord, 'createdAt' | 'requestedVia'>, message: string, now: Date): boolean {
  const created = new Date(r.createdAt).getTime();
  return !message.trim() && r.requestedVia === 'organization' && Number.isFinite(created) && now.getTime() - created < 10 * 60 * 1000;
}

/** `r` as it was BEFORE the decision: its status says what was decided on. */
export function customizationDecisionNotice(r: CustomizationRecord, decision: ClientDecision, from: string, comment: string): PlatformNotice {
  const proposal = r.status === 'PROPOSAL_SENT';
  const did = proposal ? (decision === 'approve' ? 'approved the proposal' : 'declined the proposal') : decision === 'approve' ? 'accepted the delivery' : 'asked for changes';
  const said = excerpt(comment);
  return {
    kind: 'customization_decision',
    title: `${orgOf(r)} ${did}: ${r.title}`,
    body: `${r.number}, decided by ${from}.${said ? ` They wrote: ${said}` : ''}`,
    link: customizationLink(r),
    organizationId: r.organizationId
  };
}

/** Only for grace (the service ended) and stopped; null otherwise. */
export function serviceNotice(org: { id: string; name: string }, state: ServiceState): PlatformNotice | null {
  if ((state.phase !== 'grace' && state.phase !== 'stopped') || !state.endsOn || !state.stopsOn) return null;
  const what = state.kind === 'trial' ? 'free trial' : 'subscription';
  const ended = formatIstDate(state.endsOn);
  const base = { link: `/platform/organizations/${org.id}`, organizationId: org.id };
  if (state.phase === 'stopped') {
    return { ...base, kind: 'service_stopped', title: `${org.name}: service has stopped`, body: `Their ${what} ended on ${ended} and was not renewed. Nobody there can sign in until it is renewed.` };
  }
  return { ...base, kind: 'service_ended', title: `${org.name}: ${what} ended on ${ended}`, body: `They can still work until ${formatIstDate(addDays(state.stopsOn, -1))}. Renew it before then to keep their service running.` };
}

/* --------------------------------- emails ---------------------------------- */

export const MAX_NOTIFICATION_EMAILS = 50;

export class NotificationInputError extends Error {}

export function parseNotificationEmail(raw: unknown): { email: string; name: string } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const email = typeof o.email === 'string' ? o.email.trim().toLowerCase() : '';
  // No commas, brackets or line breaks: this goes into a mail's To line.
  if (email.length > 255 || !/^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[^\s@,;<>"()]+$/.test(email)) throw new NotificationInputError('Enter a valid email address.');
  return { email, name: typeof o.name === 'string' ? o.name.replace(/\s+/g, ' ').trim().slice(0, 120) : '' };
}
