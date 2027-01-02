import {
  netOneTimeFee,
  platformNextStatuses,
  type CustomizationEvent,
  type CustomizationPricing,
  type CustomizationStatus
} from './customizationRules';

// How a customization request reads on screen, for the organization
// (/admin/customizations) and for the Platform: six stages instead of twelve
// statuses, what happens next in plain words, and the name of each move.
// Pure, safe in client and server code. The rules themselves (who may do what,
// when) stay in customizationRules.

/* ---------------------------------- stages ---------------------------------- */

export const CUSTOMIZATION_STAGES: { key: string; client: string; platform: string; statuses: CustomizationStatus[] }[] = [
  { key: 'request', client: 'Request sent', platform: 'New request', statuses: ['REQUESTED'] },
  { key: 'estimate', client: 'Review & proposal', platform: 'Review & estimate', statuses: ['UNDER_REVIEW', 'ESTIMATION'] },
  { key: 'approval', client: 'Your approval', platform: 'Client approval', statuses: ['PROPOSAL_SENT'] },
  { key: 'build', client: 'Being built', platform: 'Development', statuses: ['APPROVED', 'IN_DEVELOPMENT', 'TESTING'] },
  { key: 'check', client: 'Your check', platform: 'Client check', statuses: ['CLIENT_APPROVAL'] },
  { key: 'done', client: 'Delivered', platform: 'Delivered', statuses: ['DEPLOYED', 'COMPLETED'] }
];

/** Which stage a request is in; -1 when it was rejected or cancelled. */
export function stageIndex(status: CustomizationStatus): number {
  return CUSTOMIZATION_STAGES.findIndex((s) => s.statuses.includes(status));
}

/** True once every stage is behind it. */
export const isFinished = (status: CustomizationStatus): boolean => status === 'COMPLETED';
export const isStopped = (status: CustomizationStatus): boolean => status === 'REJECTED' || status === 'CANCELLED';

/* ------------------------------ organization side ------------------------------ */

export type GuideTone = 'info' | 'action' | 'done' | 'stopped';

export interface StatusGuide {
  label: string;
  tone: GuideTone;
  title: string;
  text: string;
}

export const CLIENT_GUIDE: Record<CustomizationStatus, StatusGuide> = {
  REQUESTED: { label: 'Sent', tone: 'info', title: 'We have your request', text: 'NANTA TECH will read it and reply here. You don’t need to do anything now.' },
  UNDER_REVIEW: { label: 'Being reviewed', tone: 'info', title: 'NANTA TECH is reviewing your request', text: 'If something is unclear, we will ask you under Messages.' },
  ESTIMATION: { label: 'Preparing proposal', tone: 'info', title: 'Your proposal is being prepared', text: 'You will see the cost and delivery date here. Nothing is charged until you approve it.' },
  PROPOSAL_SENT: { label: 'Needs your approval', tone: 'action', title: 'Your proposal is ready', text: 'Check the cost and delivery date, then approve it or tell us why not.' },
  APPROVED: { label: 'Approved', tone: 'info', title: 'Approved. Work starts soon', text: 'NANTA TECH will start building and keep you posted under Messages.' },
  IN_DEVELOPMENT: { label: 'Being built', tone: 'info', title: 'NANTA TECH is building it', text: 'We will ask you to check it when it is ready.' },
  TESTING: { label: 'Being tested', tone: 'info', title: 'We are testing it', text: 'Next, we will ask you to check it yourself.' },
  CLIENT_APPROVAL: { label: 'Ready for your check', tone: 'action', title: 'It is ready for you to check', text: 'Try it. Accept it if it works as agreed, or tell us what to change.' },
  DEPLOYED: { label: 'Delivered', tone: 'done', title: 'Delivered', text: 'It is live in your workspace. Write to us under Messages if anything is not right.' },
  COMPLETED: { label: 'Completed', tone: 'done', title: 'This request is complete', text: 'Need something more? Send a new request.' },
  REJECTED: { label: 'Declined', tone: 'stopped', title: 'This request was declined', text: 'You can still write to NANTA TECH under Messages if you want to discuss it again.' },
  CANCELLED: { label: 'Cancelled', tone: 'stopped', title: 'This request was cancelled', text: 'Send a new request if you still need it.' }
};

export type ClientFilter = 'all' | 'action' | 'progress' | 'closed';

export const CLIENT_FILTERS: { key: ClientFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'action', label: 'Needs your answer' },
  { key: 'progress', label: 'In progress' },
  { key: 'closed', label: 'Finished' }
];

export function clientFilterOf(status: CustomizationStatus): Exclude<ClientFilter, 'all'> {
  const tone = CLIENT_GUIDE[status].tone;
  return tone === 'info' ? 'progress' : tone === 'action' ? 'action' : 'closed';
}

/* -------------------------------- Platform side -------------------------------- */

/** Whose turn it is, and what to do, for the Platform. */
export const PLATFORM_GUIDE: Record<CustomizationStatus, StatusGuide & { short: string }> = {
  REQUESTED: { label: 'New', tone: 'action', short: 'Start the review', title: 'Read the request and start the review', text: 'The client sees “Being reviewed” once you start.' },
  UNDER_REVIEW: { label: 'Under review', tone: 'action', short: 'Agree what to build', title: 'Agree what has to be built', text: 'Ask the client questions under Messages and write the specification under Requirements. Then start the estimate.' },
  ESTIMATION: { label: 'Estimation', tone: 'action', short: 'Send the proposal', title: 'Set the price and send the proposal', text: 'Fill in Pricing and the delivery date under Planning, then send it to the client.' },
  PROPOSAL_SENT: { label: 'Waiting for approval', tone: 'info', short: 'Waiting for the client', title: 'Waiting for the client to approve the proposal', text: 'They approve or decline it under Administration → Customization Requests.' },
  APPROVED: { label: 'Approved', tone: 'action', short: 'Start development', title: 'The client approved. Start development', text: 'You can now raise the one-time invoice under Invoices.' },
  IN_DEVELOPMENT: { label: 'In development', tone: 'action', short: 'Finish and test', title: 'Build it, then move it to testing', text: 'Register or link the module this request delivers under Module.' },
  TESTING: { label: 'Testing', tone: 'action', short: 'Ask the client to check', title: 'Test it, then ask the client to check it', text: 'Give the module to the client under Module first, so they can try it.' },
  CLIENT_APPROVAL: { label: 'Waiting for client check', tone: 'info', short: 'Waiting for the client', title: 'Waiting for the client to accept the delivery', text: 'They accept it or ask for changes under Administration → Customization Requests.' },
  DEPLOYED: { label: 'Delivered', tone: 'action', short: 'Close the request', title: 'Delivered. Close it when nothing is left to do', text: 'Agreed monthly fees are billed from delivery onwards.' },
  COMPLETED: { label: 'Completed', tone: 'done', short: 'Nothing to do', title: 'This request is complete', text: 'Nothing is left to do here.' },
  REJECTED: { label: 'Rejected', tone: 'stopped', short: 'Closed', title: 'This request was rejected', text: 'You can reopen it if the client wants to discuss it again.' },
  CANCELLED: { label: 'Cancelled', tone: 'stopped', short: 'Closed', title: 'This request was cancelled', text: 'It can’t be reopened. Create a new request if it is needed again.' }
};

export type PlatformGroup = 'open' | 'new' | 'estimate' | 'client' | 'build' | 'delivered' | 'closed' | 'all';

/** The list's tabs. 'open' is everything that still needs someone. */
export const PLATFORM_GROUPS: { key: PlatformGroup; label: string; statuses: CustomizationStatus[] }[] = [
  { key: 'open', label: 'All open', statuses: ['REQUESTED', 'UNDER_REVIEW', 'ESTIMATION', 'PROPOSAL_SENT', 'APPROVED', 'IN_DEVELOPMENT', 'TESTING', 'CLIENT_APPROVAL', 'DEPLOYED'] },
  { key: 'new', label: 'New', statuses: ['REQUESTED'] },
  { key: 'estimate', label: 'Preparing proposal', statuses: ['UNDER_REVIEW', 'ESTIMATION'] },
  { key: 'client', label: 'Waiting for client', statuses: ['PROPOSAL_SENT', 'CLIENT_APPROVAL'] },
  { key: 'build', label: 'In development', statuses: ['APPROVED', 'IN_DEVELOPMENT', 'TESTING'] },
  { key: 'delivered', label: 'Delivered', statuses: ['DEPLOYED', 'COMPLETED'] },
  { key: 'closed', label: 'Rejected or cancelled', statuses: ['REJECTED', 'CANCELLED'] },
  { key: 'all', label: 'All', statuses: ['REQUESTED', 'UNDER_REVIEW', 'ESTIMATION', 'PROPOSAL_SENT', 'APPROVED', 'IN_DEVELOPMENT', 'TESTING', 'CLIENT_APPROVAL', 'DEPLOYED', 'COMPLETED', 'REJECTED', 'CANCELLED'] }
];

export interface PlatformMove {
  to: CustomizationStatus;
  /** What the button says. */
  label: string;
  /** What it does, shown before it is confirmed. */
  hint: string;
  /** main = the normal next step; other = a step back or the client's answer given elsewhere; stop = ends the request. */
  kind: 'main' | 'other' | 'stop';
}

const MOVES: Partial<Record<`${CustomizationStatus}>${CustomizationStatus}`, Omit<PlatformMove, 'to'>>> = {
  'REQUESTED>UNDER_REVIEW': { label: 'Start review', hint: 'The client sees that the request is being reviewed.', kind: 'main' },
  'UNDER_REVIEW>ESTIMATION': { label: 'Start estimate', hint: 'The client sees that the proposal is being prepared.', kind: 'main' },
  'ESTIMATION>PROPOSAL_SENT': { label: 'Send proposal to client', hint: 'The client sees the fee, milestones and delivery date, and approves or declines. Pricing can’t be changed after this unless you revise the proposal.', kind: 'main' },
  'ESTIMATION>UNDER_REVIEW': { label: 'Back to review', hint: 'Use this when the scope has to be discussed again.', kind: 'other' },
  'PROPOSAL_SENT>APPROVED': { label: 'Client approved outside the app', hint: 'Only if the client approved by email or on a call. Note how and when.', kind: 'other' },
  'PROPOSAL_SENT>ESTIMATION': { label: 'Revise the proposal', hint: 'Takes the proposal back so you can change the price. Send it again afterwards.', kind: 'other' },
  'APPROVED>IN_DEVELOPMENT': { label: 'Start development', hint: 'The client sees that it is being built.', kind: 'main' },
  'IN_DEVELOPMENT>TESTING': { label: 'Move to testing', hint: 'The client sees that it is being tested.', kind: 'main' },
  'TESTING>CLIENT_APPROVAL': { label: 'Ask the client to check it', hint: 'The client is asked to accept the delivery or request changes.', kind: 'main' },
  'TESTING>IN_DEVELOPMENT': { label: 'Back to development', hint: 'Use this when testing found something to fix.', kind: 'other' },
  'CLIENT_APPROVAL>DEPLOYED': { label: 'Client accepted outside the app', hint: 'Only if the client accepted by email or on a call. Note how and when.', kind: 'other' },
  'CLIENT_APPROVAL>IN_DEVELOPMENT': { label: 'Back to development', hint: 'Use this when something still has to change.', kind: 'other' },
  'DEPLOYED>COMPLETED': { label: 'Close the request', hint: 'Marks it complete. Nothing can be edited afterwards.', kind: 'main' },
  'REJECTED>UNDER_REVIEW': { label: 'Reopen the request', hint: 'Puts it back under review.', kind: 'main' }
};

/** The moves the Platform may make from a status, named by what they do. */
export function platformMoves(from: CustomizationStatus): PlatformMove[] {
  return platformNextStatuses(from).map((to) => {
    const move = MOVES[`${from}>${to}`];
    if (move) return { to, ...move };
    if (to === 'REJECTED') return { to, label: from === 'PROPOSAL_SENT' ? 'Client declined outside the app' : 'Reject', hint: 'Give the reason. The client sees it.', kind: 'stop' as const };
    return { to, label: 'Cancel request', hint: 'Give the reason. The client sees it. A cancelled request can’t be reopened.', kind: 'stop' as const };
  });
}

/* ------------------------------ messages, history ------------------------------ */

/** Something a person wrote or attached, as opposed to a step the request took. */
export const isMessage = (e: Pick<CustomizationEvent, 'kind'>): boolean => e.kind === 'comment' || e.kind === 'attachment';

/** One line saying what happened, for the history tab. */
export function historyTitle(e: Pick<CustomizationEvent, 'kind' | 'fromStatus' | 'toStatus'>, side: 'client' | 'platform'): string {
  if (e.kind === 'status') {
    if (!e.fromStatus) return 'Request created';
    return e.toStatus ? `Now: ${(side === 'client' ? CLIENT_GUIDE : PLATFORM_GUIDE)[e.toStatus].label}` : 'Updated';
  }
  if (e.kind === 'decision') return side === 'client' ? 'Your decision' : 'Client’s decision';
  return { proposal: 'Proposal sent', pricing: 'Pricing saved', invoice: 'Invoice', release: 'Module available', attachment: 'File added', comment: 'Message' }[e.kind];
}

/** Why it was rejected or cancelled, if a reason was given. */
export function stoppedReason(status: CustomizationStatus, events: Pick<CustomizationEvent, 'toStatus' | 'body'>[]): string {
  if (!isStopped(status)) return '';
  const body = [...events].reverse().find((e) => e.toStatus === status && e.body.trim())?.body ?? '';
  return body.replace(/^Proposal declined\.\s*/, '').trim(); // the client's own decision starts with the verdict
}

/* ---------------------------------- money, dates ---------------------------------- */

/** The one-time fee as it will be invoiced: after discount, plus GST. */
export function oneTimeTotals(p: Pick<CustomizationPricing, 'oneTimeFee' | 'discount' | 'gstRate'>): { net: number; gst: number; total: number } {
  const net = netOneTimeFee(p);
  const gst = Math.round(net * p.gstRate) / 100;
  return { net, gst, total: Math.round((net + gst) * 100) / 100 };
}

export const formatInr = (n: number): string => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

// A fixed time zone, so the server and the browser write the same date.
const TIME_ZONE = 'Asia/Kolkata';

/** "2 Jan 2027"; '' for no date. */
export function formatDay(value: string | null | undefined): string {
  const d = value ? new Date(value) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TIME_ZONE }) : '';
}

/** "2 Jan 2027, 3:45 pm". */
export function formatMoment(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: TIME_ZONE });
}

export const formatSize = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
