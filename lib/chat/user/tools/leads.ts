import { z } from 'zod';
import { db } from '../../../db';
import { canViewLead, computeLeadStats, findLeadById, leadStore, type LeadListQuery } from '../../../leadStore';
import { canAssignLeads } from '../../../permissions';
import { FILTER_MINE, FILTER_UNASSIGNED, FILTER_UNSET } from '../../../leadFilters';
import { prepareFreeText } from '../../../ai/chat/redact';
import type { LeadRecord } from '../../../types';
import { asViewerContext } from '../chatViewer';
import { mayUseModule } from './moduleGate';
import { HREF, istDay, leadTitle, recordCard, type ChatTool, type ToolContext, type ToolResult } from './types';

// Leads tools. Each one: 'leads' module gate → the Leads screen's own data
// function, whose first clause is leadVisibilityWhere (lib/leadStore.ts) →
// field allowlist. Phone, email, address and budget are never returned.
// Names and notes are typed by people and may contain a number, so every
// text field goes through prepareFreeText (masks contacts, caps length).

const text = (v: unknown, max = 120) => prepareFreeText(String(v ?? ''), max);
const noAccess = (ctx: ToolContext, name: string): ToolResult => ({ data: { asOf: ctx.asOf, noAccess: true }, refs: [], summary: { name, count: 0, total: null } });

function leadItem(l: LeadRecord) {
  return {
    id: l.id,
    name: text(l.name),
    company: text(l.company),
    city: text(l.city, 60),
    priority: l.priority || 'unrated',
    callOutcome: l.call_outcome || 'not_called',
    callbackDate: l.callback_at || null,
    assignedTo: l.assigned_to_name || 'Unassigned',
    convertedToProject: !!l.project_id,
    aiBand: l.ai_band ?? null,
    createdOn: istDay(l.created_at),
    href: HREF.lead(l.id)
  };
}

// ---------- search_leads ----------

const isoDate = z.iso.date();
const searchSchema = z.object({
  text: z.string().trim().max(100).optional().describe('Name, company, city, phone or email to search for'),
  priority: z.enum(['hot', 'warm', 'cool']).optional(),
  status: z.enum(['to_call', 'callback', 'callback_due', 'suitable', 'not_suitable', 'completed', 'unattended']).optional(),
  assigned: z.enum(['me', 'unassigned']).optional(),
  aiBand: z.enum(['hot', 'warm', 'cold', 'unqualified', 'none']).optional(),
  createdFrom: isoDate.optional().describe('IST date, inclusive'),
  createdTo: isoDate.optional().describe('IST date, inclusive'),
  limit: z.number().int().min(1).max(20).default(10)
});

const OUTCOME: Record<string, string> = { to_call: 'to-call', callback_due: 'callback-due' };

export const searchLeads: ChatTool<typeof searchSchema> = {
  name: 'search_leads',
  description:
    'Leads the user may see on the Leads screen, newest first, with optional filters. Phone numbers and emails are never returned. "unattended" = assigned but not called in time.',
  module: 'leads',
  opensWith: ['leads'],
  schema: searchSchema,
  async run(ctx, input) {
    if (!(await mayUseModule(ctx.viewer, 'leads'))) return noAccess(ctx, 'search_leads');
    const query: LeadListQuery = {
      search: input.text || undefined,
      priority: input.priority,
      callOutcome: input.status && input.status !== 'unattended' ? (OUTCOME[input.status] ?? input.status) : undefined,
      unattendedOnly: input.status === 'unattended',
      assignee: input.assigned === 'me' ? FILTER_MINE : input.assigned === 'unassigned' ? FILTER_UNASSIGNED : undefined,
      aiBand: input.aiBand ? [input.aiBand] : undefined,
      createdFrom: input.createdFrom,
      createdTo: input.createdTo,
      page: 1,
      pageSize: input.limit
    };
    const canAssign = await canAssignLeads(asViewerContext(ctx.viewer));
    const { leads, total } = await leadStore.listFiltered(ctx.viewer.username, ctx.viewer.userId, canAssign, query);
    const items = leads.map(leadItem);
    return {
      data: { asOf: ctx.asOf, shown: items.length, total, items },
      refs: leads.map((l) => recordCard('lead', l.id, leadTitle(l.name, l.company))),
      summary: { name: 'search_leads', count: items.length, total }
    };
  }
};

// ---------- get_lead ----------

const getSchema = z.object({ leadId: z.guid() });

export const getLead: ChatTool<typeof getSchema> = {
  name: 'get_lead',
  description: 'One lead in detail (notes, last call remark, AI next step), by the id returned from search_leads or a follow-up tool.',
  module: 'leads',
  opensWith: ['leads'],
  schema: getSchema,
  async run(ctx, input) {
    if (!(await mayUseModule(ctx.viewer, 'leads'))) return noAccess(ctx, 'get_lead');
    // Same answer for "does not exist" and "not yours": existence is not revealed.
    const lead = (await canViewLead(ctx.viewer.username, input.leadId)) ? await findLeadById(input.leadId) : undefined;
    if (!lead) return { data: { asOf: ctx.asOf, notFound: true }, refs: [], summary: { name: 'get_lead', count: 0, total: 0 } };
    const row = await db.LeadAiAssessment.findOne({
      where: { lead_id: lead.id, is_current: true } as never,
      attributes: ['score_band', 'next_best_action']
    });
    const ai = row?.get({ plain: true }) as { score_band: string; next_best_action: string } | undefined;
    return {
      data: {
        asOf: ctx.asOf,
        lead: {
          ...leadItem({ ...lead, ai_band: ai?.score_band }),
          designation: text(lead.designation),
          interests: lead.interests,
          leadSource: lead.lead_source || 'not recorded',
          plannedActions: lead.follow_up_actions.slice(0, 10).map((a) => text(a)),
          notes: text(lead.notes, 500),
          lastCall: lead.called_at ? { on: istDay(lead.called_at), by: lead.called_by_name, remark: text(lead.call_remark, 500) } : null,
          aiNextStep: ai?.next_best_action ? text(ai.next_best_action, 300) : null
        }
      },
      refs: [recordCard('lead', lead.id, leadTitle(lead.name, lead.company))],
      summary: { name: 'get_lead', count: 1, total: 1 }
    };
  }
};

// ---------- lead_stats ----------

const statsSchema = z.object({});
const MAX_PEOPLE = 20;

export const leadStats: ChatTool<typeof statsSchema> = {
  name: 'lead_stats',
  description: 'Lead counts exactly as on the Leads screen Overview: totals, today, hot, unattended, unassigned, call outcomes, origins, and per salesperson.',
  module: 'leads',
  opensWith: ['leads'],
  schema: statsSchema,
  async run(ctx) {
    if (!(await mayUseModule(ctx.viewer, 'leads'))) return noAccess(ctx, 'lead_stats');
    const canAssign = await canAssignLeads(asViewerContext(ctx.viewer));
    const s = await computeLeadStats(ctx.viewer.username, ctx.viewer.isPrivileged, ctx.viewer.userId, canAssign);
    const origins = Object.fromEntries(Object.entries(s.originCounts).map(([k, n]) => [k === FILTER_UNSET ? 'not recorded' : k, n]));
    return {
      data: {
        asOf: ctx.asOf,
        total: s.total,
        createdToday: s.today,
        hot: s.hot,
        unattended: s.unattended,
        unassigned: s.unassigned,
        assignedToMe: s.assignedToMe,
        fromMeta: { total: s.metaTotal, today: s.metaToday },
        callOutcomes: s.callStats,
        origins,
        people: {
          shown: Math.min(s.byPerson.length, MAX_PEOPLE),
          total: s.byPerson.length,
          items: s.byPerson.slice(0, MAX_PEOPLE).map((p) => ({
            name: p.name, captured: p.captured, owned: p.owned, toCall: p.toCall, called: p.called, suitable: p.suitable,
            notSuitable: p.notSuitable, callbackDue: p.callbackDue, converted: p.converted, hot: p.hot
          }))
        }
      },
      refs: [],
      summary: { name: 'lead_stats', count: 1, total: s.total }
    };
  }
};

export const LEAD_TOOLS = [searchLeads, getLead, leadStats] as ChatTool[];
