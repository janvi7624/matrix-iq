// Pure label/tone helpers shared across every TMS view component — mirrors
// lib/marketingRequestHelpers.ts's precedent. No fs/db imports here so this
// can run in 'use client' components too.

import { StatusTone } from '@/components/ui/StatusBadge';
import { PriorityTone } from '@/components/ui/PriorityBadge';
import { TmsBomRequestStatus, TmsDeliveryStatus, TmsPriority, TmsProjectStatus, TmsPurchaseStatus, TmsTaskStatus } from './types';

export const TMS_PRIORITY_LABEL: Record<TmsPriority, string> = { low: 'Low', medium: 'Medium', high: 'High' };
export const TMS_PRIORITY_TONE: Record<TmsPriority, PriorityTone> = { low: 'cool', medium: 'info', high: 'warm' };

// The fixed choices on the Project Category dropdown. 'Other' is a UI-only
// sentinel, never stored as-is — picking it reveals a text field, and the
// typed text is what actually gets submitted as project_category (see
// TmsProjectsView's handleCreate).
export const TMS_PROJECT_CATEGORY_OPTIONS = ['R&D', 'Development', 'Client'] as const;

export const TMS_PROJECT_STATUS_LABEL: Record<TmsProjectStatus, string> = {
  planning: 'Planning',
  not_started: 'Not Started',
  in_progress: 'In Progress',
  on_hold: 'On Hold',
  completed: 'Completed',
  cancelled: 'Cancelled'
};
// In Progress reads as "actively moving" (blue) and Completed reads as
// "done well" (green) — the conventional project-management color pairing
// (Jira/Linear/Asana-style), swapped from the plain confirmed/done pairing
// used elsewhere in TMS (tasks/BOM/procurement keep their own existing
// tones — this is scoped to the Projects status badge specifically).
export const TMS_PROJECT_STATUS_TONE: Record<TmsProjectStatus, StatusTone> = {
  planning: 'pending',
  not_started: 'not_started',
  in_progress: 'on_track',
  on_hold: 'at_risk',
  completed: 'confirmed',
  cancelled: 'cancelled'
};

export const TMS_TASK_STATUS_LABEL: Record<TmsTaskStatus, string> = {
  to_do: 'To Do',
  in_progress: 'In Progress',
  on_hold: 'On Hold',
  completed: 'Completed',
  cancelled: 'Cancelled',
  blocked: 'Blocked',
  ready_for_review: 'Ready for Review'
};
// Blocked/Ready for Review reuse the existing at_risk (amber)/on_track
// (blue) tones from StatusBadge rather than adding new CSS.
export const TMS_TASK_STATUS_TONE: Record<TmsTaskStatus, StatusTone> = {
  to_do: 'pending',
  in_progress: 'confirmed',
  on_hold: 'pending',
  completed: 'done',
  cancelled: 'cancelled',
  blocked: 'at_risk',
  ready_for_review: 'on_track'
};

export const TMS_BOM_STATUS_LABEL: Record<TmsBomRequestStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  under_review: 'Under Review',
  approved: 'Approved by Technical Manager',
  admin_approved: 'Approved by Administration',
  finance_approved: 'Approved by Finance',
  payment_done: 'Payment Done',
  received: 'Material Received',
  rejected: 'Rejected',
  sent_for_procurement: 'Sent for Procurement',
  completed: 'Completed'
};
export const TMS_BOM_STATUS_TONE: Record<TmsBomRequestStatus, StatusTone> = {
  draft: 'pending',
  submitted: 'pending',
  under_review: 'pending',
  approved: 'confirmed',
  admin_approved: 'confirmed',
  finance_approved: 'confirmed',
  payment_done: 'confirmed',
  received: 'done',
  rejected: 'rejected',
  sent_for_procurement: 'confirmed',
  completed: 'done'
};

// "Which approval is still pending" now lives in lib/tmsBomApprovalChain.ts
// (bomPendingWithLabel), derived from the same stage trail the detail page
// renders. The fixed-string version that used to be here named "Technical
// Manager" for a step that belongs to the requester's own department
// manager, and named Finance as the next step even when no Finance Approver
// was configured to take it.

export const TMS_PURCHASE_STATUS_LABEL: Record<TmsPurchaseStatus, string> = {
  requested: 'Requested',
  quotation_required: 'Quotation Required',
  quotation_received: 'Quotation Received',
  approval_pending: 'Approval Pending',
  approved: 'Approved',
  po_created: 'PO Created',
  ordered: 'Ordered',
  cancelled: 'Cancelled'
};
export const TMS_PURCHASE_STATUS_TONE: Record<TmsPurchaseStatus, StatusTone> = {
  requested: 'pending',
  quotation_required: 'pending',
  quotation_received: 'pending',
  approval_pending: 'pending',
  approved: 'confirmed',
  po_created: 'confirmed',
  ordered: 'done',
  cancelled: 'cancelled'
};

export const TMS_DELIVERY_STATUS_LABEL: Record<TmsDeliveryStatus, string> = {
  pending: 'Pending',
  partially_received: 'Partially Received',
  received: 'Received',
  cancelled: 'Cancelled'
};
export const TMS_DELIVERY_STATUS_TONE: Record<TmsDeliveryStatus, StatusTone> = {
  pending: 'pending',
  partially_received: 'confirmed',
  received: 'done',
  cancelled: 'cancelled'
};

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

// WHAT/WHERE/WHO/WHEN/PRIORITY in one notification — a vague "a task was
// assigned to you" that doesn't say what the task even is was a specific
// reported complaint ("received notifications that a task was expected of
// me, but did not really know what the task was"). Shared by the task
// create and reassignment routes (app/api/tms/tasks/route.ts and
// [id]/route.ts) so the two notification moments never drift apart.
export function formatTmsDueDate(due: string): string {
  if (!due) return 'No due date set';
  try {
    return new Date(due + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return due;
  }
}

export function taskAssignedNotification(taskName: string, projectName: string, assignerName: string, priority: TmsPriority, dueDate: string): { title: string; body: string } {
  return {
    title: 'New Task Assigned',
    body: `"${taskName}"\nProject: ${projectName}\nAssigned by: ${assignerName}\nPriority: ${TMS_PRIORITY_LABEL[priority]}\nDue: ${formatTmsDueDate(dueDate)}`
  };
}

// The engineer-facing task-action vocabulary (POST /api/tms/tasks/[id]/update)
// — shared between the server store (lib/tmsTaskStore.ts, which re-exports
// this rather than redeclaring it) and 'use client' views, since this file
// has no fs/db imports and is safe in the browser.
export type EngineerTaskAction = 'start' | 'progress' | 'blocked' | 'ready_for_review' | 'reopen';

export const TMS_TASK_ACTION_LABEL: Record<EngineerTaskAction, string> = {
  start: 'Start Task',
  progress: 'Log Progress',
  blocked: 'Mark Blocked',
  // Resolves straight to 'completed' now (lib/tmsTaskStore.ts's
  // ACTION_STATUS) — no manager approval gate, so the button reads as what
  // it actually does.
  ready_for_review: 'Mark Complete',
  reopen: 'Resume'
};

export const TMS_ROLE_LABEL: Record<string, string> = {
  'technical-manager': 'Technical Manager',
  'team-lead': 'Team Lead',
  engineer: 'Engineer',
  technician: 'Technician'
};

// Projects whose manually set progress_percent is shown instead of the
// task-derived figure (one-off, by request: TMS-PRJ-0035 has 2/2 tasks done
// but only ~5% of the real work).
export const MANUAL_PROGRESS_PROJECTS = new Set<string>(['TMS-PRJ-0035']);

/**
 * The progress % to show for a TMS project. A Completed project is 100% —
 * a project could be marked Completed while its manual progress was never
 * moved off 0, and showed "Completed" next to "0%". Otherwise the manual
 * progress_percent, clamped to 0–100.
 */
export function tmsProjectProgress(project: { status?: string; progress_percent?: number | string | null }): number {
  if (project.status === 'completed') return 100;
  return Math.max(0, Math.min(100, Number(project.progress_percent) || 0));
}

// The Edit project form keeps Status and Progress % in step, both ways.
// Completed and 100% always go together; Not started is always 0%.

/** Status picked: what Progress % becomes. `reopenProgress` is used when moving off Completed. */
export function progressForStatus(current: { status: TmsProjectStatus; progressPercent: number }, next: TmsProjectStatus, reopenProgress: number): number {
  if (next === 'completed') return 100;
  if (next === 'not_started') return 0;
  return current.status === 'completed' ? reopenProgress : current.progressPercent;
}

/** Progress typed: what Status becomes. `reopenStatus` is used when dropping below 100%. A cancelled project stays cancelled. */
export function statusForProgress(current: TmsProjectStatus, progress: number, reopenStatus: TmsProjectStatus): TmsProjectStatus {
  if (current === 'cancelled') return current;
  if (progress >= 100) return 'completed';
  const next = current === 'completed' ? reopenStatus : current;
  return next === 'not_started' && progress > 0 ? 'in_progress' : next;
}
