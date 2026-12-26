import { z } from 'zod';
import { buildFollowUpSheet, buildTeamFollowUpSheets, FOLLOW_UP_SHEET_MODULE_KEY, sheetItemCount, visibleFollowUpTeam } from '../../../salesFollowUpSheet';
import { prepareFreeText } from '../../../ai/chat/redact';
import { mayUseModule } from './moduleGate';
import { HREF, leadTitle, recordCard, type ChatRecord, type ChatTool, type ToolContext, type ToolResult } from './types';

// Follow-up Sheet tools: the screen's own builders (lib/salesFollowUpSheet.ts),
// for today only, like the screen. Phone numbers and quotation amounts are
// dropped. The sheet builders check no module, so the gate here is the page's
// (app/follow-ups/page.tsx).

const text = (v: unknown, max = 120) => prepareFreeText(String(v ?? ''), max);
const noAccess = (ctx: ToolContext, name: string): ToolResult => ({ data: { asOf: ctx.asOf, noAccess: true }, refs: [], summary: { name, count: 0, total: null } });

const mineSchema = z.object({ limit: z.number().int().min(1).max(20).default(10).describe('Items per group') });

export const getMyFollowUps: ChatTool<typeof mineSchema> = {
  name: 'get_my_follow_ups',
  description:
    "The signed-in user's own Follow-up Sheet for today: sales deals, lead call-backs, leads never called, sent quotations with no recent follow-up, and interior designs. Each group has its true total.",
  module: 'leads',
  opensWith: [FOLLOW_UP_SHEET_MODULE_KEY],
  schema: mineSchema,
  async run(ctx, input) {
    if (!(await mayUseModule(ctx.viewer, FOLLOW_UP_SHEET_MODULE_KEY))) return noAccess(ctx, 'get_my_follow_ups');
    const sheet = await buildFollowUpSheet({ id: ctx.viewer.userId, username: ctx.viewer.username }, ctx.today);
    const refs: ChatRecord[] = [];
    const group = <T extends { id: string }>(rows: T[], map: (r: T) => Record<string, unknown>, card?: (r: T) => ChatRecord) => {
      const page = rows.slice(0, input.limit);
      if (card) refs.push(...page.map(card));
      return { shown: page.length, total: rows.length, items: page.map(map) };
    };
    const total = sheetItemCount(sheet);
    const data = {
      asOf: ctx.asOf,
      date: sheet.date,
      total,
      salesDeals: group(sheet.deals, (d) => ({ id: d.id, name: text(d.name), client: text(d.client), stage: d.stage, dueDate: d.dueDate, daysOverdue: d.daysOverdue, href: HREF.sales_project(d.id) }), (d) => recordCard('sales_project', d.id, d.name)),
      leadCallbacks: group(sheet.callbacks, (c) => ({ id: c.id, name: text(c.name), company: text(c.company), dueDate: c.dueDate, daysOverdue: c.daysOverdue, lastRemark: text(c.lastRemark, 200), href: HREF.lead(c.id) }), (c) => recordCard('lead', c.id, leadTitle(c.name, c.company))),
      leadsNeverCalled: group(sheet.leads, (l) => ({ id: l.id, name: text(l.name), company: text(l.company), assignedOn: l.assignedOn, daysWaiting: l.daysWaiting, href: HREF.lead(l.id) }), (l) => recordCard('lead', l.id, leadTitle(l.name, l.company))),
      quotations: group(sheet.quotations, (q) => ({ number: q.number, client: text(q.client), lastFollowUp: q.lastFollowUp || null, daysSince: q.daysSince })),
      designs: group(sheet.designs ?? [], (d) => ({ name: text(d.name), client: text(d.client), status: d.status, daysSince: d.daysSince }))
    };
    const count = data.salesDeals.shown + data.leadCallbacks.shown + data.leadsNeverCalled.shown + data.quotations.shown + data.designs.shown;
    return { data, refs, summary: { name: 'get_my_follow_ups', count, total } };
  }
};

const teamSchema = z.object({ limit: z.number().int().min(1).max(30).default(20) });

export const getTeamFollowUps: ChatTool<typeof teamSchema> = {
  name: 'get_team_follow_ups',
  description: "How many follow-ups are pending today for each salesperson the user oversees, most first. Counts only. People with nothing pending are left out.",
  module: 'leads',
  opensWith: [FOLLOW_UP_SHEET_MODULE_KEY],
  schema: teamSchema,
  async run(ctx, input) {
    if (!(await mayUseModule(ctx.viewer, FOLLOW_UP_SHEET_MODULE_KEY))) return noAccess(ctx, 'get_team_follow_ups');
    // Narrower than the screen on purpose (design §0.11): the screen gives the
    // whole sales team to every isPrivileged role, including a manager of
    // another department. Here "everyone" needs viewAllDepartments; anyone
    // else gets only the Sales departments they manage.
    const viewer = { username: ctx.viewer.username, isPrivileged: ctx.viewer.viewAllDepartments };
    if (!(await visibleFollowUpTeam(viewer)).length) return noAccess(ctx, 'get_team_follow_ups');
    const members = await buildTeamFollowUpSheets(viewer, ctx.today);
    const items = members.slice(0, input.limit).map((m) => ({
      name: m.name,
      department: m.department,
      pending: m.pending,
      salesDeals: m.sheet.deals.length,
      leadCallbacks: m.sheet.callbacks.length,
      leadsNeverCalled: m.sheet.leads.length,
      quotations: m.sheet.quotations.length,
      designs: m.sheet.designs?.length ?? 0
    }));
    return {
      data: { asOf: ctx.asOf, date: ctx.today, shown: items.length, total: members.length, totalPending: members.reduce((n, m) => n + m.pending, 0), items },
      refs: [],
      summary: { name: 'get_team_follow_ups', count: items.length, total: members.length }
    };
  }
};

export const FOLLOW_UP_TOOLS = [getMyFollowUps, getTeamFollowUps] as ChatTool[];
