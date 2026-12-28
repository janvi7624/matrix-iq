import { addDays, daysBetween, formatIstDate, istDate } from '../dailyReportTime';
import { NANTA_ORG_ID, type OrgStatus } from '../tenant/organizations';

// When an organization's trial or subscription ends:
//
//   current   up to and including the end date
//   grace     the 7 days after it: everything still works, the organization's
//             admins are reminded once a day and see a notice in the app
//   stopped   after that: nobody in it can sign in or use the app, until the
//             Platform team renews it (or a subscription invoice is paid).
//             Nothing is deleted.
//
// Everything here is pure. The dates decide the state on every read, so a
// renewal works at once. The one thing that is stored is the notice
// (profile.serviceNotice, written by lib/platform/serviceEndSweep.ts with the
// first reminder): an organization is stopped only on the date its admins
// were told, never without a notice.
//
// An organization with no end date never expires. A trial's end is
// organizations.trial_ends_at; a subscription's is profile.subscriptionEndsOn.

export const GRACE_DAYS = 7;

export interface ServiceNotice {
  /** The end date this notice is about; a different end date (a renewal) makes it void. */
  endsOn: string;
  /** The first day without service, as told to the admins. */
  stopsOn: string;
  /** The last day a reminder went out. */
  lastOn: string;
  /** Set once the "service stopped" message went out. */
  stoppedOn?: string;
}

export interface ServiceOrg {
  id: string;
  status: OrgStatus;
  trial_ends_at: string | Date | null;
  profile: { subscriptionEndsOn?: unknown; serviceNotice?: unknown } | null;
}

export type ServicePhase = 'open' | 'current' | 'grace' | 'stopped';
export type ServiceKind = 'trial' | 'subscription';

export interface ServiceState {
  phase: ServicePhase;
  kind: ServiceKind;
  /** The last paid (or trial) day; null when there is no end date. */
  endsOn: string | null;
  /** The first day without service; null when there is no end date. */
  stopsOn: string | null;
  /** current: days until the end date (0 = ends today). grace: days of service left, today included. */
  daysLeft: number | null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const later = (a: string, b: string) => (a > b ? a : b);

export function readServiceNotice(raw: unknown): ServiceNotice | null {
  const n = raw as Partial<ServiceNotice> | null | undefined;
  if (!n || typeof n !== 'object') return null;
  if (![n.endsOn, n.stopsOn, n.lastOn].every((d) => typeof d === 'string' && DATE_RE.test(d))) return null;
  return n as ServiceNotice;
}

/** The last day of the trial or subscription, or null when it has no end. */
export function serviceEndsOn(org: ServiceOrg): string | null {
  if (org.status === 'trial') {
    const end = org.trial_ends_at ? new Date(org.trial_ends_at) : null;
    return end && !Number.isNaN(end.getTime()) ? istDate(end) : null;
  }
  const end = org.profile?.subscriptionEndsOn;
  return typeof end === 'string' && DATE_RE.test(end) ? end : null;
}

/**
 * The first day without service: 7 full days after the end date, and never
 * less than 7 days after the first reminder (`today` when none went out yet).
 */
export function graceStopsOn(endsOn: string, today: string): string {
  return later(addDays(endsOn, GRACE_DAYS + 1), addDays(today, GRACE_DAYS));
}

export function serviceState(org: ServiceOrg, now: Date): ServiceState {
  const kind: ServiceKind = org.status === 'trial' ? 'trial' : 'subscription';
  const endsOn = serviceEndsOn(org);
  // Only organizations in use have a service period; paused, cancelled and
  // deleted ones follow their own status. The home organization never ends.
  if (!endsOn || org.id === NANTA_ORG_ID || !['trial', 'active', 'past_due'].includes(org.status)) {
    return { phase: 'open', kind, endsOn: null, stopsOn: null, daysLeft: null };
  }
  const today = istDate(now);
  const notice = readServiceNotice(org.profile?.serviceNotice);
  const told = notice?.endsOn === endsOn ? notice : null;
  if (today <= endsOn) {
    return { phase: 'current', kind, endsOn, stopsOn: addDays(endsOn, GRACE_DAYS + 1), daysLeft: daysBetween(today, endsOn) };
  }
  const stopsOn = told ? told.stopsOn : graceStopsOn(endsOn, today);
  if (today >= stopsOn) return { phase: 'stopped', kind, endsOn, stopsOn, daysLeft: 0 };
  return { phase: 'grace', kind, endsOn, stopsOn, daysLeft: daysBetween(today, stopsOn) };
}

/* ------------------------------- wording ------------------------------- */

const noun = (kind: ServiceKind) => (kind === 'trial' ? 'free trial' : 'subscription');

/** What the organization's admins read, in the app and by email. Only for grace and stopped. */
export function serviceMessage(state: ServiceState, contactEmail: string): { title: string; body: string; urgent: boolean } | null {
  if ((state.phase !== 'grace' && state.phase !== 'stopped') || !state.endsOn || !state.stopsOn) return null;
  const ended = formatIstDate(state.endsOn);
  if (state.phase === 'stopped') {
    return {
      title: 'Your MatrixIQ service has stopped',
      body: `Your ${noun(state.kind)} ended on ${ended} and was not renewed, so nobody in your organization can sign in. Your data is safe. To start again, contact NANTA TECH at ${contactEmail}.`,
      urgent: true
    };
  }
  const days = state.daysLeft ?? 0;
  const left = days <= 1 ? 'Today is the last day.' : `${days} days left.`;
  return {
    title: `Your MatrixIQ ${noun(state.kind)} ended on ${ended}`,
    body: `Renew by ${formatIstDate(addDays(state.stopsOn, -1))} to keep using MatrixIQ. ${left} After that, nobody in your organization can sign in until it is renewed. Your data stays safe. To renew, contact NANTA TECH at ${contactEmail}.`,
    urgent: days <= 2
  };
}

/** Short status for the Platform panel; null when there is nothing to say. */
export function serviceLabel(state: ServiceState): string | null {
  const name = state.kind === 'trial' ? 'Trial' : 'Subscription';
  if (state.phase === 'open') return null;
  if (state.phase === 'stopped') return `${name} ended, service stopped`;
  const days = state.daysLeft ?? 0;
  if (state.phase === 'grace') return days <= 1 ? `${name} ended, stops tomorrow` : `${name} ended, stops in ${days} days`;
  return days === 0 ? `${name} ends today` : `${name} ends in ${days} day${days === 1 ? '' : 's'}`;
}
