import { Op } from 'sequelize';
import { z } from 'zod';
import { db } from '../../../db';
import { isModuleAccessAllowed } from '../../../moduleConfigStore';
import { isUserADepartmentManager } from '../../../departmentStore';
import { requireTeamTasksModule } from '../../../teamTasksAccess';
import { requireTmsAction } from '../../../tmsAccess';
import { generalTaskVisibilityWhere } from '../../../generalTaskStore';
import { tmsTaskVisibilityWhere } from '../../../tmsTaskStore';
import { asTmsViewer, asViewerContext, moduleViewer } from '../chatViewer';
import { HREF, type ChatTool, type ToolContext, type ToolResult } from './types';

// Tasks tools (first batch). Each one: module gate (same as its screen) →
// record scope (the screen's own where-builder) → DB COUNT for the true
// total + LIMITed page → field allowlist. Two task systems, kept apart:
// "general tasks" (admin / hr / team sources, lib/generalTaskStore.ts) and
// "TMS tasks" (technical team, lib/tmsTaskStore.ts).

const GENERAL_CLOSED = ['completed', 'cancelled', 'approved', 'rejected', 'declined'];
const TMS_CLOSED = ['completed', 'cancelled'];
const SOURCE_LABEL: Record<string, string> = { admin: 'Admin task', hr: 'HR task', team: 'Team task' };

const statusFilter = z.enum(['open', 'overdue', 'due_today']).optional();
const limit = z.number().int().min(1).max(20).default(10);

function dueClause(field: string, status: 'open' | 'overdue' | 'due_today' | undefined, today: string): Record<string, unknown> {
  if (status === 'overdue') return { [field]: { [Op.lt]: today } };
  if (status === 'due_today') return { [field]: today };
  return {};
}

function generalItem(row: Record<string, unknown>) {
  const assignee = row.assignee as { name?: string } | null;
  return {
    id: row.id as string,
    title: String(row.title ?? '').slice(0, 200),
    status: row.status,
    priority: row.priority,
    deadline: row.deadline ?? null,
    source: SOURCE_LABEL[String(row.source_module)] ?? 'Task',
    assignee: assignee?.name ?? '',
    href: row.source_module === 'team' ? HREF.team_task() : HREF.general_task(row.id as string)
  };
}

function tmsItem(row: Record<string, unknown>) {
  const assignee = row.assignee as { name?: string } | null;
  const project = row.project as { name?: string } | null;
  return {
    id: row.id as string,
    title: String(row.title ?? '').slice(0, 200),
    status: row.status,
    priority: row.priority,
    deadline: row.due_date ?? null,
    source: 'TMS task',
    tmsProject: project?.name ?? '',
    assignee: assignee?.name ?? '',
    href: HREF.tms_task(row.id as string)
  };
}

const GENERAL_ATTRS = ['id', 'title', 'status', 'priority', 'deadline', 'source_module'];
const TMS_ATTRS = ['id', 'title', 'status', 'priority', 'due_date'];
const generalIncludes = () => [{ model: db.User, as: 'assignee', attributes: ['name'] }];
const tmsIncludes = () => [
  { model: db.User, as: 'assignee', paranoid: false, attributes: ['name'] },
  { model: db.TmsProject, as: 'project', attributes: ['name'] }
];

async function page(model: 'GeneralTask' | 'TmsTask', where: Record<string | symbol, unknown>, n: number) {
  const m = model === 'GeneralTask' ? db.GeneralTask : db.TmsTask;
  const order = model === 'GeneralTask' ? [['deadline', 'ASC']] : [['due_date', 'ASC']];
  const [total, rows] = await Promise.all([
    m.count({ where: where as never }),
    m.findAll({
      where: where as never,
      attributes: model === 'GeneralTask' ? GENERAL_ATTRS : TMS_ATTRS,
      include: (model === 'GeneralTask' ? generalIncludes() : tmsIncludes()) as never,
      order: order as never,
      limit: n
    })
  ]);
  return { total, rows: rows.map((r) => r.get({ plain: true }) as Record<string, unknown>) };
}

async function mayUseModule(ctx: ToolContext, key: string): Promise<boolean> {
  const isDeptManager = await isUserADepartmentManager(ctx.viewer.username);
  return isModuleAccessAllowed(key, moduleViewer(ctx.viewer, isDeptManager));
}

// ---------- get_my_pending_tasks ----------

const myPendingSchema = z.object({ status: statusFilter, limit });

export const getMyPendingTasks: ChatTool<typeof myPendingSchema> = {
  name: 'get_my_pending_tasks',
  description:
    "The signed-in user's own open tasks from BOTH task systems: general tasks (Admin/HR/Team) and TMS tasks. Each item is labelled with its source. Use status 'overdue' or 'due_today' to narrow.",
  module: 'tasks',
  schema: myPendingSchema,
  async run(ctx, input): Promise<ToolResult> {
    const status = input.status;
    const general: { ok: boolean | 'no_access'; total: number; items: ReturnType<typeof generalItem>[] } = { ok: false, total: 0, items: [] };
    const tms: { ok: boolean | 'no_access'; total: number; items: ReturnType<typeof tmsItem>[] } = { ok: false, total: 0, items: [] };

    try {
      if (await mayUseModule(ctx, 'my-tasks')) {
        const r = await page('GeneralTask', { assignee_id: ctx.viewer.userId, status: { [Op.notIn]: GENERAL_CLOSED }, ...dueClause('deadline', status, ctx.today) }, input.limit);
        Object.assign(general, { ok: true, total: r.total, items: r.rows.map(generalItem) });
      } else general.ok = 'no_access';
    } catch {
      general.ok = false;
    }
    try {
      if (await mayUseModule(ctx, 'tms-tasks')) {
        const r = await page('TmsTask', { assignee_id: ctx.viewer.userId, status: { [Op.notIn]: TMS_CLOSED }, ...dueClause('due_date', status, ctx.today) }, input.limit);
        Object.assign(tms, { ok: true, total: r.total, items: r.rows.map(tmsItem) });
      } else tms.ok = 'no_access';
    } catch {
      tms.ok = false;
    }
    const incomplete = general.ok === false || tms.ok === false;
    return {
      data: {
        asOf: ctx.asOf,
        incomplete,
        ...(incomplete ? { note: `Could not load ${general.ok === false ? 'general' : 'TMS'} tasks; this answer is incomplete.` } : {}),
        generalTasks: general.ok === 'no_access' ? undefined : { shown: general.items.length, total: general.total, items: general.items },
        tmsTasks: tms.ok === 'no_access' ? undefined : { shown: tms.items.length, total: tms.total, items: tms.items }
      },
      refs: [...general.items.map((i) => ({ type: 'general_task' as const, id: i.id })), ...tms.items.map((i) => ({ type: 'tms_task' as const, id: i.id }))],
      summary: { name: 'get_my_pending_tasks', count: general.items.length + tms.items.length, total: general.total + tms.total }
    };
  }
};

// ---------- list_team_tasks ----------

const teamSchema = z.object({ status: statusFilter, limit });

export const listTeamTasks: ChatTool<typeof teamSchema> = {
  name: 'list_team_tasks',
  description: 'Open Team Tasks (general tasks with source Team) that the user may see on the Team Tasks screen.',
  module: 'tasks',
  schema: teamSchema,
  async run(ctx, input): Promise<ToolResult> {
    const viewer = asViewerContext(ctx.viewer);
    if (!(await requireTeamTasksModule(viewer))) {
      return { data: { asOf: ctx.asOf, noAccess: true }, refs: [], summary: { name: 'list_team_tasks', count: 0, total: null } };
    }
    const scope = await generalTaskVisibilityWhere(viewer, { sourceModule: 'team' });
    const where = { [Op.and]: [scope, { status: { [Op.notIn]: GENERAL_CLOSED } }, dueClause('deadline', input.status, ctx.today)] };
    const r = await page('GeneralTask', where, input.limit);
    const items = r.rows.map(generalItem);
    return {
      data: { asOf: ctx.asOf, shown: items.length, total: r.total, items },
      refs: items.map((i) => ({ type: 'general_task' as const, id: i.id })),
      summary: { name: 'list_team_tasks', count: items.length, total: r.total }
    };
  }
};

// ---------- list_tms_tasks ----------

const tmsSchema = z.object({ status: statusFilter, limit });

export const listTmsTasks: ChatTool<typeof tmsSchema> = {
  name: 'list_tms_tasks',
  description: 'Open TMS (technical team) tasks the user may see on the TMS Tasks screen. Not the same as Team Tasks.',
  module: 'tasks',
  schema: tmsSchema,
  async run(ctx, input): Promise<ToolResult> {
    const viewer = asTmsViewer(ctx.viewer);
    if (!(await requireTmsAction(viewer, 'tms-tasks', 'view'))) {
      return { data: { asOf: ctx.asOf, noAccess: true }, refs: [], summary: { name: 'list_tms_tasks', count: 0, total: null } };
    }
    const scope = await tmsTaskVisibilityWhere(viewer);
    const where = { [Op.and]: [scope ?? {}, { status: { [Op.notIn]: TMS_CLOSED } }, dueClause('due_date', input.status, ctx.today)] };
    const r = await page('TmsTask', where, input.limit);
    const items = r.rows.map(tmsItem);
    return {
      data: { asOf: ctx.asOf, shown: items.length, total: r.total, items },
      refs: items.map((i) => ({ type: 'tms_task' as const, id: i.id })),
      summary: { name: 'list_tms_tasks', count: items.length, total: r.total }
    };
  }
};

export const TASK_TOOLS = [getMyPendingTasks, listTeamTasks, listTmsTasks] as ChatTool[];
