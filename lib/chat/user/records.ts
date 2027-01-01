import { Op } from 'sequelize';
import { db } from '../../db';
import { leadVisibilityWhere } from '../../leadStore';
import { projectOwnerWhere } from '../../projectStore';
import { generalTaskVisibilityWhere } from '../../generalTaskStore';
import { tmsTaskVisibilityWhere } from '../../tmsTaskStore';
import { requireTeamTasksModule } from '../../teamTasksAccess';
import { requireTmsAction } from '../../tmsAccess';
import { FOLLOW_UP_SHEET_MODULE_KEY } from '../../salesFollowUpSheet';
import { asTmsViewer, asViewerContext, type ChatViewer } from './chatViewer';
import { CHAT_SCREENS, isChatScreen } from '../screens';
import { mayOpenScreen, mayUseModule } from './tools/moduleGate';
import { moduleCard, modulesFor } from './tools/moduleGuide';
import { leadTitle, projectTitle, recordCard, recordKey, type ChatRecord, type ToolItemRef } from './tools/types';

// Saved references → cards, for GET /api/chat/conversations/:id. Only {type,
// id} is stored, so access AND the title are read again now: a record the
// user can no longer open is simply left out.

type Where = Record<string | symbol, unknown>;
type Row = { get(o: { plain: true }): unknown };

const both = (scope: unknown, ids: string[]): never => ({ [Op.and]: [scope ?? {}, { id: { [Op.in]: ids } }] }) as never;
const plain = (rows: unknown[]) => (rows as Row[]).map((r) => r.get({ plain: true }) as Record<string, string>);

const LOADERS: Record<ToolItemRef['type'], (v: ChatViewer, ids: string[]) => Promise<ChatRecord[]>> = {
  async lead(v, ids) {
    if (!(await mayUseModule(v, 'leads'))) return [];
    const rows = await db.Lead.findAll({ where: both(await leadVisibilityWhere(v.username), ids), attributes: ['id', 'name', 'company'] });
    return plain(rows).map((r) => recordCard('lead', r.id, leadTitle(r.name, r.company)));
  },
  async general_task(v, ids) {
    const any: Where[] = [];
    if (await mayUseModule(v, 'my-tasks')) any.push({ assignee_id: v.userId });
    const ctx = asViewerContext(v);
    if (await requireTeamTasksModule(ctx)) any.push(await generalTaskVisibilityWhere(ctx, { sourceModule: 'team' }));
    if (!any.length) return [];
    const rows = await db.GeneralTask.findAll({ where: both({ [Op.or]: any }, ids), attributes: ['id', 'title', 'source_module'] });
    return plain(rows).map((r) => recordCard('general_task', r.id, r.title, r.source_module));
  },
  async tms_task(v, ids) {
    const any: Where[] = [];
    if (await mayUseModule(v, 'tms-tasks')) any.push({ assignee_id: v.userId });
    const viewer = asTmsViewer(v);
    if (await requireTmsAction(viewer, 'tms-tasks', 'view')) any.push(((await tmsTaskVisibilityWhere(viewer)) ?? { id: { [Op.in]: ids } }) as Where);
    if (!any.length) return [];
    const rows = await db.TmsTask.findAll({ where: both({ [Op.or]: any }, ids), attributes: ['id', 'name'] });
    return plain(rows).map((r) => recordCard('tms_task', r.id, r.name));
  },
  async sales_project(v, ids) {
    const any: Where[] = [];
    // Own deals reach the chat through the Follow-up Sheet, which links them too.
    if (await mayUseModule(v, FOLLOW_UP_SHEET_MODULE_KEY)) any.push({ created_by: v.userId });
    if (await mayUseModule(v, 'projects')) any.push(await projectOwnerWhere(v.username));
    if (!any.length) return [];
    const rows = await db.Project.findAll({ where: both({ [Op.or]: any }, ids), attributes: ['id', 'project_name', 'company', 'client_name'] });
    return plain(rows).map((r) => recordCard('sales_project', r.id, projectTitle(r)));
  },
  async screen(v, ids) {
    const out: ChatRecord[] = [];
    for (const id of ids) if (isChatScreen(id) && (await mayOpenScreen(v, id))) out.push(recordCard('screen', id, `Open ${CHAT_SCREENS[id].label}`));
    return out;
  },
  async module(v, ids) {
    const wanted = new Set(ids);
    return (await modulesFor(v)).filter((m) => wanted.has(m.key)).map(moduleCard).filter((c): c is ChatRecord => !!c);
  }
};

export async function resolveRecords(viewer: ChatViewer, refs: ToolItemRef[]): Promise<Map<string, ChatRecord>> {
  const byType = new Map<ToolItemRef['type'], Set<string>>();
  for (const r of refs) byType.set(r.type, (byType.get(r.type) ?? new Set()).add(r.id));
  const out = new Map<string, ChatRecord>();
  for (const [type, ids] of byType) {
    const load = LOADERS[type];
    if (!load) continue;
    // One type failing leaves its cards out; it never breaks the conversation.
    for (const rec of await load(viewer, [...ids]).catch(() => [] as ChatRecord[])) out.set(recordKey(rec), rec);
  }
  return out;
}
