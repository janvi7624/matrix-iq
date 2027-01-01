import { Model, Op } from 'sequelize';
import { TmsTaskRecord, TmsTaskStatus, TmsTaskUpdateRecord } from './types';
import { db, isUuid } from './db';
import { canManageAllTmsTasks, isTmsAdminTier, tmsTeamDepartmentIds, TmsViewer } from './tmsAccess';
import { EngineerTaskAction } from './tmsLabels';

export type { EngineerTaskAction };

// start_date/due_date are DATEONLY columns — an unvalidated garbage string
// (not just '', which toAttr below already nulls out) reaches Postgres
// directly and throws, surfacing as a leaked raw DB error via
// apiErrorResponse (same bug class fixed in projectStore's filter params).
// Routes validate with this before ever building a record/patch.
export function isValidDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const FIELDS = [
  { name: 'project_id' },
  { name: 'name' },
  { name: 'assignee_id', kind: 'nullable' as const },
  { name: 'department_id', kind: 'nullable' as const },
  { name: 'description' },
  { name: 'priority' },
  { name: 'status' },
  { name: 'progress_percent', kind: 'number' as const },
  { name: 'start_date', kind: 'nullable' as const },
  { name: 'due_date', kind: 'nullable' as const },
  { name: 'completion_date', kind: 'nullable' as const },
  { name: 'remarks' },
  { name: 'attachments', kind: 'json' as const }
];

function isoOrEmpty(value: unknown): string {
  if (!value) return '';
  return value instanceof Date ? value.toISOString() : String(value);
}

function toAttr(value: unknown, kind: string): unknown {
  if (kind === 'nullable') return value === '' || value === undefined ? null : value;
  if (kind === 'number') return value === '' || value === undefined || value === null ? null : value;
  return value;
}

const creatorInclude = { get model() { return db.User; }, as: 'creator', paranoid: false, attributes: ['id', 'username'] };
const assigneeInclude = { get model() { return db.User; }, as: 'assignee', paranoid: false, attributes: ['id', 'name'] };
const deptInclude = { get model() { return db.Department; }, as: 'department', attributes: ['id', 'name'] };
const projectInclude = { get model() { return db.TmsProject; }, as: 'project', attributes: ['id', 'name'] };
const ALL_INCLUDES = [creatorInclude, assigneeInclude, deptInclude, projectInclude];

function toRecord(row: Model): TmsTaskRecord {
  const plain = row.get({ plain: true }) as Record<string, unknown>;
  const record: Record<string, unknown> = {
    id: plain.id,
    created_at: isoOrEmpty(plain.createdAt),
    created_by: (plain.creator as { username?: string } | null)?.username ?? '',
    project_name: (plain.project as { name?: string } | null)?.name ?? '',
    assignee_name: (plain.assignee as { name?: string } | null)?.name ?? '',
    department_name: (plain.department as { name?: string } | null)?.name ?? '',
    updated_at: isoOrEmpty(plain.updatedAt)
  };
  for (const { name, kind = 'string' } of FIELDS) {
    const raw = plain[name];
    if (kind === 'nullable') record[name] = raw ?? '';
    else if (kind === 'number') record[name] = raw === null || raw === undefined ? 0 : Number(raw);
    else if (kind === 'json') record[name] = raw ?? [];
    else record[name] = raw ?? '';
  }
  return record as unknown as TmsTaskRecord;
}

async function readAll(): Promise<TmsTaskRecord[]> {
  const rows = await db.TmsTask.findAll({ include: ALL_INCLUDES, order: [['due_date', 'ASC']] });
  return rows.map(toRecord);
}

// Row-level visibility, in three tiers:
//
//   • Admin / superadmin            every task, every department
//   • Team Lead / Technical Manager their OWN department's tasks, plus their own
//   • Engineer / Technician         only tasks assigned to or created by them
//
// The middle tier used to get readAll() as well, which is why a task raised
// by Robotics was visible to every AI and AV manager — the same
// cross-department leak that canAccessTmsProjectRow in lib/tmsProjectStore.ts
// already closes on the project side ("a Robotics Manager must not be able to
// manipulate an AV-only project"). tms_tasks.department_id is a real FK, so
// this scopes on it directly rather than joining back through the project.
//
// A manager-tier viewer with no department on file falls through to their own
// tasks only — deliberately not "everything", since an unset department is
// missing information, not permission.
// The WHERE list() applies, exported for callers that need a true COUNT or a
// LIMITed page (the chatbot). null = admin tier, no filter (list() reads all).
export async function tmsTaskVisibilityWhere(viewer: TmsViewer): Promise<Record<string | symbol, unknown> | null> {
  if (isTmsAdminTier(viewer)) return null;

  const ownId = viewer.userId || '00000000-0000-0000-0000-000000000000';
  const scopes: Record<string, unknown>[] = [{ assignee_id: ownId }, { created_by: ownId }];
  if (await canManageAllTmsTasks(viewer)) {
    const teamDepartmentIds = await tmsTeamDepartmentIds(viewer);
    if (teamDepartmentIds.length) scopes.push({ department_id: teamDepartmentIds });
  }
  return { [Op.or]: scopes };
}

async function list(viewer: TmsViewer): Promise<TmsTaskRecord[]> {
  const where = await tmsTaskVisibilityWhere(viewer);
  if (!where) return readAll();

  const rows = await db.TmsTask.findAll({
    where: where as never,
    include: ALL_INCLUDES,
    order: [['due_date', 'ASC']]
  });
  return rows.map(toRecord);
}

// For an arbitrary target person (not the calling viewer) — e.g. the Person
// Performance Dashboard drill-down, where the caller has already authorized
// itself to view that person's data via resolveVisibilityScope. Unlike
// list(viewer), this deliberately does not also match created_by: a task
// someone merely created for someone else isn't "their" task the way an
// assignment is.
async function listForAssignee(userId: string): Promise<TmsTaskRecord[]> {
  if (!isUuid(userId)) return [];
  const rows = await db.TmsTask.findAll({ where: { assignee_id: userId } as never, include: ALL_INCLUDES, order: [['due_date', 'ASC']] });
  return rows.map(toRecord);
}

async function findById(id: string): Promise<TmsTaskRecord | undefined> {
  if (!isUuid(id)) return undefined;
  const row = await db.TmsTask.findByPk(id, { include: ALL_INCLUDES });
  return row ? toRecord(row) : undefined;
}

// Every task under one project, unfiltered by assignee/department — for the
// Sales side's read-only "My Sold Projects" detail (lib/tmsSalesVisibility.ts),
// where the caller has already authorized itself to view THIS PROJECT (the
// project's own sales_person_username, not a TMS department/role) before
// calling this. Same "caller already authorized itself" shape as
// listForAssignee above, just scoped by project instead of person.
async function listForProject(projectId: string): Promise<TmsTaskRecord[]> {
  if (!isUuid(projectId)) return [];
  const rows = await db.TmsTask.findAll({ where: { project_id: projectId } as never, include: ALL_INCLUDES, order: [['due_date', 'ASC']] });
  return rows.map(toRecord);
}

async function create(record: TmsTaskRecord): Promise<TmsTaskRecord> {
  const attrs: Record<string, unknown> = {};
  for (const { name, kind = 'string' } of FIELDS) attrs[name] = toAttr((record as unknown as Record<string, unknown>)[name], kind);
  const creator = await db.User.findOne({ where: { username: record.created_by } as never });

  const row = await db.TmsTask.create({ ...attrs, created_by: creator ? creator.get('id') : null } as never);
  const withAssoc = await db.TmsTask.findByPk(row.get('id') as string, { include: ALL_INCLUDES });
  return toRecord(withAssoc as Model);
}

// Where a reopened task goes back to: the last progress logged before it was
// completed, or 0 when none was ever logged.
async function progressBeforeCompletion(taskId: string): Promise<number> {
  const last = await db.TmsTaskUpdate.findOne({
    where: { task_id: taskId, status_at_update: { [Op.ne]: 'completed' }, progress_percent: { [Op.lt]: 100 } } as never,
    order: [['created_at', 'DESC']]
  });
  return last ? Number(last.get('progress_percent')) || 0 : 0;
}

async function update(id: string, patch: Partial<TmsTaskRecord>, expectedStatus?: TmsTaskStatus): Promise<TmsTaskRecord | null> {
  if (!isUuid(id)) return null;
  const row = await db.TmsTask.findByPk(id);
  if (!row) return null;

  const attrs: Record<string, unknown> = {};
  const patchObj = patch as unknown as Record<string, unknown>;
  for (const { name, kind = 'string' } of FIELDS) {
    if (name in patchObj) attrs[name] = toAttr(patchObj[name], kind);
  }
  // Whatever path completes a task, a completed task is 100% done.
  if (attrs.status === 'completed') attrs.progress_percent = 100;
  // ...a task put back to To Do has not started, and a reopened one is no
  // longer 100%.
  else if (attrs.status === 'to_do') attrs.progress_percent = 0;
  else if (typeof attrs.status === 'string' && row.get('status') === 'completed' && !('progress_percent' in attrs)) {
    attrs.progress_percent = await progressBeforeCompletion(id);
  }

  // Auto-set/clear completion_date on transitions into/out of 'completed' —
  // "when" the task was completed, not "how long it took" (no duration/hours
  // are ever derived from this — see the module's no-time-tracking rule).
  if (typeof patch.status === 'string' && !('completion_date' in patchObj)) {
    const current = row.get({ plain: true }) as Record<string, unknown>;
    if (patch.status === 'completed' && current.status !== 'completed') {
      attrs.completion_date = new Date().toISOString().slice(0, 10);
    } else if (patch.status !== 'completed' && current.status === 'completed') {
      attrs.completion_date = null;
    }
  }

  // Conditional on the status the caller read before deciding this was a
  // valid transition (e.g. isValidEngineerTransition/recordTaskUpdate) —
  // two concurrent engineer actions on the same task (double-click, or two
  // different actions racing) would otherwise both pass that read-time
  // check and both write, leaving two conflicting TmsTaskUpdate history
  // rows and two manager notifications for what should be one transition.
  // Same pattern as reimbursementSheetStore's accounts-complete guard.
  if (expectedStatus !== undefined) {
    const [affected] = await db.TmsTask.update(attrs as never, {
      where: { id, status: expectedStatus } as never
    });
    if (!affected) return null;
  } else {
    await row.update(attrs as never);
  }
  const withAssoc = await db.TmsTask.findByPk(id, { include: ALL_INCLUDES });
  return toRecord(withAssoc as Model);
}

async function remove(id: string, viewerIsPrivilegedOrManages: boolean): Promise<boolean> {
  if (!viewerIsPrivilegedOrManages) return false;
  if (!isUuid(id)) return false;
  const row = await db.TmsTask.findByPk(id);
  if (!row) return false;
  await row.destroy();
  return true;
}

// Shared by both app/api/tms/tasks/[id]/route.ts (manager PATCH) and
// app/api/tms/tasks/[id]/update/route.ts (engineer action) — the one shared
// re-derivation of who may act on a single task. Mirrors list()'s tiers on
// purpose: previously anyone passing the manage-all gate could PATCH any
// task in any department just by knowing its id, even one that never
// appeared in their own list.
export async function canAccessTask(
  viewer: TmsViewer,
  task: { assignee_id: string; created_by: string; department_id: string }
): Promise<boolean> {
  // created_by is a resolved username (see toRecord above); assignee_id
  // stays the raw FK, hence comparing against viewer.userId, not viewer.username.
  if (task.created_by === viewer.username || task.assignee_id === viewer.userId) return true;
  if (isTmsAdminTier(viewer)) return true;
  if (!(await canManageAllTmsTasks(viewer))) return false;
  // Manager tier, scoped to their own team. A task with no department cannot
  // be scoped, so it stays with its creator, its assignee and the admins —
  // fail closed, since this is a permission decision. department_id is a
  // required parameter precisely so a caller cannot reach this by omission:
  // every task created through the API inherits its project's department
  // (NOT NULL), so an empty one means a legacy or hand-edited row.
  if (!task.department_id) return false;
  return (await tmsTeamDepartmentIds(viewer)).includes(task.department_id);
}

// 'ready_for_review' used to stop here and wait for a manager to click
// "Approve & Complete" (TmsTaskDetailView.tsx) before the task counted as
// done anywhere — dashboards, analytics, the AI Daily Report status mirror
// (lib/aiTmsStatusMapping.ts). In practice managers often never did that, so
// finished work sat stuck at "Ready for Review" forever and under-counted
// as not-completed on every graph that reads task status. The action now
// completes the task directly — no manager approval gate on completion.
// The action KEY stays 'ready_for_review' (unchanged wire format / history
// rows / AI task-link mapping); only what it resolves to changed. Existing
// tasks already sitting in 'ready_for_review' are a separate one-time data
// fix, not something this mapping touches retroactively.
const ACTION_STATUS: Record<EngineerTaskAction, TmsTaskStatus> = {
  start: 'in_progress',
  progress: 'in_progress',
  blocked: 'blocked',
  ready_for_review: 'completed',
  reopen: 'in_progress'
};

// Valid FROM -> TO transitions for a non-manager-tier actor (engineer/
// technician working their own task) — manager-tier/privileged callers
// bypass this entirely via the existing generic PATCH route, which keeps
// today's unrestricted behavior unchanged. 'progress' doesn't change status
// at all (just logs a progress update while staying in_progress).
const VALID_TRANSITIONS: Record<TmsTaskStatus, EngineerTaskAction[]> = {
  to_do: ['start'],
  in_progress: ['progress', 'blocked', 'ready_for_review'],
  blocked: ['reopen'],
  ready_for_review: [],
  on_hold: [],
  completed: [],
  cancelled: []
};

export function isValidEngineerTransition(currentStatus: TmsTaskStatus, action: EngineerTaskAction): boolean {
  return (VALID_TRANSITIONS[currentStatus] || []).includes(action);
}

// The generic PATCH route (app/api/tms/tasks/[id]/route.ts) is reachable by
// a task's own assignee too (canAccessTask grants edit to assignee/creator,
// not just manager-tier) — so a raw `{status: 'completed'}` PATCH would
// otherwise let an engineer bypass every transition rule above entirely.
// This re-derives the same allowed FROM->TO edges directly from
// VALID_TRANSITIONS (via each action's resulting status) for that route to
// gate non-manager-tier status changes with, without duplicating the map.
export function isValidNonManagerStatusChange(from: TmsTaskStatus, to: TmsTaskStatus): boolean {
  if (from === to) return true;
  return (VALID_TRANSITIONS[from] || []).some((action) => ACTION_STATUS[action] === to);
}

// Logging 100% progress is the same as marking the task complete.
export function resolveEngineerAction(action: EngineerTaskAction, progressPercent?: number): EngineerTaskAction {
  return action === 'progress' && progressPercent !== undefined && progressPercent >= 100 ? 'ready_for_review' : action;
}

export function statusForEngineerAction(action: EngineerTaskAction): TmsTaskStatus {
  return ACTION_STATUS[action];
}

function toUpdateRecord(row: Model): TmsTaskUpdateRecord {
  const plain = row.get({ plain: true }) as Record<string, unknown>;
  const updatedBy = plain.updatedBy as { username?: string; name?: string } | null;
  return {
    id: plain.id as string,
    taskId: plain.task_id as string,
    progressPercent: Number(plain.progress_percent) || 0,
    statusAtUpdate: plain.status_at_update as TmsTaskStatus,
    remark: (plain.remark as string) ?? '',
    attachments: Array.isArray(plain.attachments) ? (plain.attachments as string[]) : [],
    updatedByName: updatedBy?.name ?? updatedBy?.username ?? '',
    updatedByUsername: updatedBy?.username ?? '',
    createdAt: isoOrEmpty(plain.created_at)
  };
}

export async function listTaskUpdates(taskId: string): Promise<TmsTaskUpdateRecord[]> {
  if (!isUuid(taskId)) return [];
  const rows = await db.TmsTaskUpdate.findAll({
    where: { task_id: taskId } as never,
    include: [{ model: db.User, as: 'updatedBy', paranoid: false, attributes: ['id', 'username', 'name'] }],
    order: [['created_at', 'DESC']]
  });
  return rows.map(toUpdateRecord);
}

export interface RecordTaskUpdateInput {
  taskId: string;
  status: TmsTaskStatus;
  progressPercent?: number;
  remark: string;
  updatedByUserId: string;
  expectedCurrentStatus?: TmsTaskStatus;
}

// Inserts the immutable update-history row and patches the task's live
// status/progress together — this, not the generic update() above, is what
// app/api/tms/tasks/[id]/update/route.ts calls, so every engineer action
// always leaves a trail.
export async function recordTaskUpdate(input: RecordTaskUpdateInput): Promise<TmsTaskRecord | null> {
  // Completed always means 100% — an update marked Completed used to record
  // 0% whenever no number was sent, so the history read "0% · Completed".
  const requested = input.status === 'completed' ? 100 : input.progressPercent;
  const clampedProgress = requested === undefined ? undefined : Math.max(0, Math.min(100, requested));
  const patch: Record<string, unknown> = { status: input.status };
  if (clampedProgress !== undefined) patch.progress_percent = clampedProgress;

  // Apply the guarded status transition FIRST — only write the immutable
  // history row below if it actually lands, so a lost race (see update())
  // never leaves an orphaned TmsTaskUpdate row for a transition that didn't
  // happen.
  const updated = await update(input.taskId, patch as Partial<TmsTaskRecord>, input.expectedCurrentStatus);
  if (!updated) return null;

  await db.TmsTaskUpdate.create({
    task_id: input.taskId,
    // No number sent → record where the task actually stands, not 0.
    progress_percent: clampedProgress ?? (Number(updated.progress_percent) || 0),
    status_at_update: input.status,
    remark: input.remark || '',
    updated_by: input.updatedByUserId
  } as never);

  return updated;
}

export interface RecentTaskUpdate extends TmsTaskUpdateRecord {
  taskName: string;
}

// For the Person Dashboard's "recent activity" — joins across every task
// this person is assigned to, not just one task's own history (that's
// listTaskUpdates above).
export async function listRecentTaskUpdatesForAssignee(userId: string, limit = 10): Promise<RecentTaskUpdate[]> {
  if (!isUuid(userId)) return [];
  const rows = await db.TmsTaskUpdate.findAll({
    include: [
      { model: db.User, as: 'updatedBy', paranoid: false, attributes: ['id', 'username', 'name'] },
      { model: db.TmsTask, as: 'task', attributes: ['id', 'name'], where: { assignee_id: userId } as never, required: true }
    ],
    order: [['created_at', 'DESC']],
    limit
  });
  return rows.map((row) => {
    const plain = row.get({ plain: true }) as Record<string, unknown>;
    const task = plain.task as { name?: string } | null;
    return { ...toUpdateRecord(row), taskName: task?.name ?? '' };
  });
}

export const tmsTaskStore = { list, readAll, listForAssignee, listForProject, findById, create, update, remove };
