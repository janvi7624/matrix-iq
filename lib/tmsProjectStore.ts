import { Model, Op, UniqueConstraintError } from 'sequelize';
import { TmsProjectRecord } from './types';
import { db, isUuid } from './db';
import { isTmsAdminTier, isTmsManagerTier, tmsTeamDepartmentIds, TmsViewer } from './tmsAccess';

const FIELDS = [
  { name: 'project_code' },
  { name: 'name' },
  { name: 'client_name' },
  { name: 'client_contact' },
  { name: 'description' },
  { name: 'department_id', kind: 'nullable' as const },
  { name: 'project_type' },
  { name: 'project_category' },
  { name: 'project_manager_id', kind: 'nullable' as const },
  { name: 'team_member_ids', kind: 'json' as const },
  { name: 'start_date', kind: 'nullable' as const },
  { name: 'estimated_close_date', kind: 'nullable' as const },
  { name: 'actual_close_date', kind: 'nullable' as const },
  { name: 'deadline', kind: 'nullable' as const },
  { name: 'budget', kind: 'number' as const },
  { name: 'status' },
  { name: 'priority' },
  { name: 'progress_percent', kind: 'number' as const },
  { name: 'remarks' },
  { name: 'attachments', kind: 'json' as const },
  { name: 'completion_details', kind: 'raw' as const },
  { name: 'sales_project_id', kind: 'nullable' as const },
  { name: 'sales_person_name' },
  { name: 'sales_person_username' }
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

// paranoid: false on display includes — users are soft-deleted (Exit employee → Delete account);
// their projects stay as they were, with their name (same as lib/reimbursementStore.ts).
const creatorInclude = { get model() { return db.User; }, as: 'creator', paranoid: false, attributes: ['id', 'username'] };
const managerInclude = { get model() { return db.User; }, as: 'projectManager', paranoid: false, attributes: ['id', 'name'] };
const deptInclude = { get model() { return db.Department; }, as: 'department', attributes: ['id', 'name'] };
const departmentsInclude = { get model() { return db.Department; }, as: 'departments', attributes: ['id', 'name'], through: { attributes: [] } };
const ALL_INCLUDES = [creatorInclude, managerInclude, deptInclude, departmentsInclude];

// team_member_ids is a plain JSONB array of user ids (see db/models/tmsProject.js's
// comment) — not a Sequelize association, so resolving display names is a
// separate batch lookup, same "gather every id referenced across rows, one
// query, map back" approach as lib/departmentStore.ts's resolveManagerNames.
async function resolveTeamNames(rows: Model[]): Promise<Map<string, string>> {
  const allIds = new Set<string>();
  rows.forEach((row) => {
    const plain = row.get({ plain: true }) as Record<string, unknown>;
    (Array.isArray(plain.team_member_ids) ? (plain.team_member_ids as string[]) : []).forEach((id) => allIds.add(id));
  });
  if (!allIds.size) return new Map();
  // paranoid: false — an exited (soft-deleted) team member keeps their name on the project, like reimbursements.
  const users = await db.User.findAll({ where: { id: [...allIds] } as never, attributes: ['id', 'name'], paranoid: false });
  return new Map(users.map((u) => [u.get('id') as string, u.get('name') as string]));
}

function toRecord(row: Model, teamNameMap: Map<string, string>): TmsProjectRecord {
  const plain = row.get({ plain: true }) as Record<string, unknown>;
  const teamIds = Array.isArray(plain.team_member_ids) ? (plain.team_member_ids as string[]) : [];
  const departments = Array.isArray(plain.departments) ? (plain.departments as { id: string; name: string }[]) : [];
  const record: Record<string, unknown> = {
    id: plain.id,
    created_at: isoOrEmpty(plain.createdAt),
    created_by: (plain.creator as { username?: string } | null)?.username ?? '',
    department_name: (plain.department as { name?: string } | null)?.name ?? '',
    department_ids: departments.map((d) => d.id),
    department_names: departments.map((d) => d.name),
    project_manager_name: (plain.projectManager as { name?: string } | null)?.name ?? '',
    team_member_names: teamIds.map((id) => teamNameMap.get(id)).filter((n): n is string => !!n),
    updated_at: isoOrEmpty(plain.updatedAt)
  };
  for (const { name, kind = 'string' } of FIELDS) {
    const raw = plain[name];
    if (kind === 'nullable') record[name] = raw ?? '';
    else if (kind === 'number') record[name] = raw === null || raw === undefined ? 0 : Number(raw);
    else if (kind === 'raw') record[name] = raw ?? null;
    else if (kind === 'json') record[name] = raw ?? (name === 'team_member_ids' ? [] : []);
    else record[name] = raw ?? '';
  }
  return record as unknown as TmsProjectRecord;
}

async function toRecords(rows: Model[]): Promise<TmsProjectRecord[]> {
  const teamNameMap = await resolveTeamNames(rows);
  return rows.map((row) => toRecord(row, teamNameMap));
}

// Row-level visibility, 3 tiers: superadmin/admin see every project across
// every department; technical-manager/team-lead see every project touching
// their own department (via tms_project_departments — a combined project is
// visible to EVERY member department's manager, not just its primary one);
// engineer/technician see only projects they created, manage, or are a team
// member on (department-agnostic, unaffected by combined projects).
// A TMS project created off the back of a Sales assignment only belongs in
// TMS once that deal is actually won. syncTmsProjectForAssignment
// (lib/tmsHandoff.ts) creates one the moment a technical person is assigned,
// which happens while the deal is still being chased — so TMS filled up with
// projects for deals still in progress, and kept the ones that were lost.
// Those carry no manager and no dates, so they also dragged the department
// health gauge down (see lib/departmentScoring.ts).
//
// Only projects LINKED to a Sales project are judged: a project created
// natively in TMS has no linked deal and is always visible.
//
// findById is deliberately NOT filtered — an existing deep link, and any task
// or BOM already raised under one of these, must still resolve.
async function hideUnwonSalesProjects(records: TmsProjectRecord[]): Promise<TmsProjectRecord[]> {
  if (!records.length) return records;
  const links = await db.Project.findAll({
    where: { tms_project_id: records.map((r) => r.id) } as never,
    attributes: ['tms_project_id', 'status']
  });
  const blocked = new Set<string>();
  for (const link of links) {
    if ((link.get('status') as string) !== 'won') blocked.add(link.get('tms_project_id') as string);
  }
  return blocked.size ? records.filter((r) => !blocked.has(r.id)) : records;
}

// Unscoped read of every TMS project — for Department Health scoring
// (lib/departmentScoring.ts), which averages a whole department and so must
// see every member's projects regardless of who is looking at the gauge.
// Deliberately separate from list() below, whose viewer scoping is exactly
// what a score must NOT inherit: it would give two people different numbers
// for the same department.
async function readAll(): Promise<TmsProjectRecord[]> {
  const rows = await db.TmsProject.findAll({ include: ALL_INCLUDES, order: [['created_at', 'DESC']] });
  return hideUnwonSalesProjects(await toRecords(rows));
}

// Both reads go through hideUnwonSalesProjects, so the scoped list and the
// unscoped scoring read can never disagree about what exists in TMS.
async function list(viewer: TmsViewer): Promise<TmsProjectRecord[]> {
  const records = await hideUnwonSalesProjects(await listForViewer(viewer));
  return attachTaskDerivedProgress(records);
}

/**
 * Fills in task_derived_progress for a whole list in ONE query.
 *
 * The per-project computeTaskDerivedProgress below is right for a detail
 * page looking at one project; calling it per row would be a query per
 * project. This groups the counts in a single pass instead, so the list can
 * show the same number the detail page does without a round trip per row.
 */
async function attachTaskDerivedProgress(records: TmsProjectRecord[]): Promise<TmsProjectRecord[]> {
  const ids = records.map((r) => r.id).filter(Boolean);
  if (!ids.length) return records;
  const rows = await db.TmsTask.findAll({
    where: { project_id: ids } as never,
    attributes: ['project_id', 'status']
  });
  const tally = new Map<string, { done: number; total: number }>();
  for (const row of rows) {
    const pid = row.get('project_id') as string;
    const entry = tally.get(pid) || { done: 0, total: 0 };
    entry.total += 1;
    if (row.get('status') === 'completed') entry.done += 1;
    tally.set(pid, entry);
  }
  // Same arithmetic as computeTaskDerivedProgress, including null for a
  // project with no tasks — the two must not disagree.
  return records.map((r) => {
    const t = tally.get(r.id);
    return { ...r, task_derived_progress: t && t.total ? Math.round((t.done / t.total) * 100) : null };
  });
}

async function listForViewer(viewer: TmsViewer): Promise<TmsProjectRecord[]> {
  // Admin / superadmin only — was viewer.isPrivileged, which also let the
  // 'manager' role read every department's projects. See isTmsAdminTier.
  if (isTmsAdminTier(viewer)) {
    const rows = await db.TmsProject.findAll({ include: ALL_INCLUDES, order: [['created_at', 'DESC']] });
    return toRecords(rows);
  }

  // Manager tier: technical-manager / team-lead as before, and now the
  // 'manager' role too, which lands here instead of on the branch above so
  // it sees its own team and no further.
  if (isTmsManagerTier(viewer) || viewer.isPrivileged) {
    const teamDepartmentIds = await tmsTeamDepartmentIds(viewer);
    const memberships = teamDepartmentIds.length
      ? await db.TmsProjectDepartment.findAll({ where: { department_id: teamDepartmentIds } as never, attributes: ['tms_project_id'] })
      : [];
    const projectIds = memberships.map((m) => m.get('tms_project_id') as string);
    // Plus any project they were personally put on. A project manager may
    // now borrow somebody from another department (see the team pickers in
    // TmsProjectsView / TmsProjectDetailView), and a borrowed team-lead or
    // technical-manager would otherwise never see the project they were
    // added to — their own department's list is all this branch returns.
    const ownId = viewer.userId;
    const where = ownId
      ? { [Op.or]: [...(projectIds.length ? [{ id: projectIds }] : []), { project_manager_id: ownId }, { created_by: ownId }, { team_member_ids: { [Op.contains]: [ownId] } }] }
      : projectIds.length
        ? { id: projectIds }
        : null;
    if (!where) return [];
    const rows = await db.TmsProject.findAll({
      where: where as never,
      include: ALL_INCLUDES,
      order: [['created_at', 'DESC']]
    });
    return toRecords(rows);
  }

  const ownId = viewer.userId || '00000000-0000-0000-0000-000000000000';
  const rows = await db.TmsProject.findAll({
    where: {
      [Op.or]: [{ project_manager_id: ownId }, { created_by: ownId }, { team_member_ids: { [Op.contains]: [ownId] } }]
    } as never,
    include: ALL_INCLUDES,
    order: [['created_at', 'DESC']]
  });
  return toRecords(rows);
}

// Row-level authorization for a single project, mirroring list()'s tiering —
// needed because the [id] routes (GET/PATCH/DELETE/extend-deadline) fetch a
// project directly by id, bypassing list()'s filtering entirely. Without
// this, requireTmsAction()'s module-level check alone ("is tms-projects
// visible to this role+department at all") lets any manager-tier viewer
// reach ANY project by id regardless of department — exactly the "Robotics
// Manager must not be able to manipulate an AV-only project" case the TMS
// access-control spec calls out explicitly.
export function canAccessTmsProjectRow(
  viewer: TmsViewer,
  project: Pick<TmsProjectRecord, 'department_id' | 'department_ids' | 'project_manager_id' | 'team_member_ids' | 'created_by'>
): boolean {
  if (viewer.isPrivileged) return true;
  const ownId = viewer.userId;
  // Personal membership grants access at every tier. For a plain engineer
  // this is the only route; for the manager tier it is additional to their
  // department's projects, so a manager borrowed onto another department's
  // project can actually open it.
  const isOnThisProject =
    !!ownId && (project.project_manager_id === ownId || project.team_member_ids.includes(ownId) || project.created_by === viewer.username);
  if (isOnThisProject) return true;
  if (isTmsManagerTier(viewer)) {
    const deptIds = project.department_ids.length ? project.department_ids : [project.department_id];
    return !!viewer.departmentId && deptIds.includes(viewer.departmentId);
  }
  return false;
}

// For an arbitrary target person (not the calling viewer) — same reasoning
// as lib/tmsTaskStore.ts's listForAssignee: the Daily Report "create a TMS
// task in one of my projects" picker needs the REPORT'S employee's own
// projects, which is usually but not always the acting viewer (a manager
// filing on someone's behalf is the exception). Same three-way membership
// test listForViewer's own-tier branch already uses (project manager,
// creator, or team member), just parameterized by id instead of viewer.
async function listForMember(employeeId: string): Promise<TmsProjectRecord[]> {
  if (!isUuid(employeeId)) return [];
  // created_by is a raw UUID FK on tms_projects (unlike tms_tasks', which is
  // resolved to a username) — confirmed by creatorInclude's own join
  // condition above (ON TmsProject.created_by = creator.id). No separate
  // username lookup needed; employeeId compares directly.
  const rows = await db.TmsProject.findAll({
    where: {
      [Op.or]: [{ project_manager_id: employeeId }, { created_by: employeeId }, { team_member_ids: { [Op.contains]: [employeeId] } }]
    } as never,
    include: ALL_INCLUDES,
    order: [['name', 'ASC']]
  });
  return hideUnwonSalesProjects(await toRecords(rows));
}

async function findById(id: string): Promise<TmsProjectRecord | undefined> {
  if (!isUuid(id)) return undefined;
  const row = await db.TmsProject.findByPk(id, { include: ALL_INCLUDES });
  return row ? (await toRecords([row]))[0] : undefined;
}

// Writes the tms_project_departments membership rows to match `departmentIds`
// exactly (replace, not merge) — called from both create() and update() so
// "which departments does this project touch" never drifts from what was
// last submitted.
async function syncDepartments(tmsProjectId: string, departmentIds: string[], transaction: unknown): Promise<void> {
  await db.TmsProjectDepartment.destroy({ where: { tms_project_id: tmsProjectId } as never, transaction: transaction as never });
  const unique = Array.from(new Set(departmentIds.filter(Boolean)));
  if (!unique.length) return;
  await db.TmsProjectDepartment.bulkCreate(
    unique.map((departmentId) => ({ tms_project_id: tmsProjectId, department_id: departmentId })) as never,
    { transaction: transaction as never }
  );
}

async function create(record: TmsProjectRecord): Promise<TmsProjectRecord> {
  const attrs: Record<string, unknown> = {};
  for (const { name, kind = 'string' } of FIELDS) attrs[name] = toAttr((record as unknown as Record<string, unknown>)[name], kind);
  const creator = await db.User.findOne({ where: { username: record.created_by } as never });

  const departmentIds = record.department_ids && record.department_ids.length ? record.department_ids : record.department_id ? [record.department_id] : [];

  // project_code is computed by the caller from a read-everything/find-max/+1
  // scan (nextTmsProjectCode), which two concurrent creates can race to the
  // same value for — the DB's unique constraint then rejects the loser. Self-
  // heal by regenerating a fresh code and retrying, instead of surfacing that
  // as a raw validation-error 500 to whichever request lost the race.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const createdId = await db.sequelize.transaction(async (t) => {
        const row = await db.TmsProject.create({ ...attrs, created_by: creator ? creator.get('id') : null } as never, { transaction: t });
        const id = row.get('id') as string;
        await syncDepartments(id, departmentIds, t);
        return id;
      });
      const withAssoc = await db.TmsProject.findByPk(createdId, { include: ALL_INCLUDES });
      return (await toRecords([withAssoc as Model]))[0];
    } catch (error) {
      const isCodeCollision =
        error instanceof UniqueConstraintError &&
        Object.keys((error as UniqueConstraintError).fields || {}).includes('project_code');
      if (!isCodeCollision || attempt === 2) throw error;
      attrs.project_code = await nextTmsProjectCode();
    }
  }
  // Unreachable — the loop above always returns or throws.
  throw new Error('Failed to create TMS project');
}

async function update(id: string, patch: Partial<TmsProjectRecord>): Promise<TmsProjectRecord | null> {
  if (!isUuid(id)) return null;
  const row = await db.TmsProject.findByPk(id);
  if (!row) return null;

  const attrs: Record<string, unknown> = {};
  const patchObj = patch as unknown as Record<string, unknown>;
  for (const { name, kind = 'string' } of FIELDS) {
    if (name in patchObj) attrs[name] = toAttr(patchObj[name], kind);
  }
  // Marking a project Completed finishes its progress too (same rule as a
  // TMS task: lib/tmsTaskStore.ts sets 100 on completion).
  if (attrs.status === 'completed') attrs.progress_percent = 100;

  await db.sequelize.transaction(async (t) => {
    await row.update(attrs as never, { transaction: t });
    if (patch.department_ids) await syncDepartments(id, patch.department_ids, t);
  });

  const withAssoc = await db.TmsProject.findByPk(id, { include: ALL_INCLUDES });
  return (await toRecords([withAssoc as Model]))[0];
}

// A project with any linked task/BOM request/procurement record can't be
// deleted — same "in use -> block, not silently orphan" pattern as
// lib/projectStore.ts's isProjectInUse / lib/departmentStore.ts's
// deleteDepartment.
async function isProjectInUse(id: string): Promise<boolean> {
  const [tasks, bomRequests, procurements] = await Promise.all([
    db.TmsTask.count({ where: { project_id: id } as never }),
    db.TmsBomRequest.count({ where: { project_id: id } as never }),
    db.TmsProcurement.count({ where: { project_id: id } as never })
  ]);
  return tasks + bomRequests + procurements > 0;
}

async function remove(id: string, viewerIsPrivilegedOrManages: boolean): Promise<{ ok: boolean; reason?: string }> {
  if (!viewerIsPrivilegedOrManages) return { ok: false, reason: 'Project not found' };
  if (!isUuid(id)) return { ok: false, reason: 'Project not found' };
  const row = await db.TmsProject.findByPk(id);
  if (!row) return { ok: false, reason: 'Project not found' };
  if (await isProjectInUse(id)) {
    return { ok: false, reason: 'This project has linked tasks, BOM requests, or procurement records and cannot be deleted.' };
  }
  await row.destroy();
  return { ok: true };
}

// Live, derived-from-tasks progress — shown alongside (never overwriting)
// the manually-set progress_percent field, since some projects (e.g. one
// with no tasks yet) still rely on that manual figure. completed/total task
// count, not weighted by priority/size — simplest honest reading of "how
// much of the work is done".
export async function computeTaskDerivedProgress(tmsProjectId: string): Promise<number | null> {
  const tasks = await db.TmsTask.findAll({ where: { project_id: tmsProjectId } as never, attributes: ['status'] });
  if (!tasks.length) return null;
  const completed = tasks.filter((t) => t.get('status') === 'completed').length;
  return Math.round((completed / tasks.length) * 100);
}

export const tmsProjectStore = { list, readAll, findById, listForMember, create, update, remove };

// TMS-PRJ-<seq> — same "read everything, find the max sequence, +1" approach
// as lib/deliveryChallanStore.ts's nextDcNumber().
export async function nextTmsProjectCode(): Promise<string> {
  const rows = await db.TmsProject.findAll({ attributes: ['project_code'], paranoid: false });
  const prefix = 'TMS-PRJ-';
  const pattern = /^TMS-PRJ-(\d+)$/;
  const max = rows.reduce((acc, r) => {
    const code = r.get('project_code') as string;
    const match = code ? code.match(pattern) : null;
    return match ? Math.max(acc, parseInt(match[1], 10)) : acc;
  }, 0);
  return `${prefix}${String(max + 1).padStart(4, '0')}`;
}
