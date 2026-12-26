import { z } from 'zod';
import { canAccessProject, findProjectById, listLastRemarks, projectStore } from '../../../projectStore';
import { closedProjectsVisible } from '../../../projectVisibility';
import { STAGE_LABEL } from '../../../projectStages';
import { prepareFreeText } from '../../../ai/chat/redact';
import { PROJECT_STAGES, type ProjectRecord, type ProjectStatus } from '../../../types';
import { mayUseModule } from './moduleGate';
import { HREF, istDay, projectTitle, recordCard, type ChatTool, type ToolContext, type ToolResult } from './types';

// Sales project tools (the Project Dashboard; never TMS projects). Each one:
// 'projects' module gate → the screen's own rule: projectOwnerWhere for the
// list, canAccessProject for one record → field allowlist. The approximate
// value is returned because both project screens show it to everyone who can
// open the project. Never returned: phone, email, address, contact persons,
// usernames, quotation and PO amounts, department split, lost reason, notes,
// timeline, and everything the detail page loads with privileged access
// (visits, demos, quotations, negotiations, POs, installations, challans).

const text = (v: unknown, max = 120) => prepareFreeText(String(v ?? ''), max);
const noAccess = (ctx: ToolContext, name: string): ToolResult => ({ data: { asOf: ctx.asOf, noAccess: true }, refs: [], summary: { name, count: 0, total: null } });
const card = (p: ProjectRecord) => recordCard('sales_project', p.id, projectTitle(p));

function projectItem(p: ProjectRecord) {
  return {
    id: p.id,
    name: text(projectTitle(p)),
    client: text(p.client_name),
    company: text(p.company),
    stage: STAGE_LABEL[p.stage] ?? p.stage,
    status: p.status,
    priority: p.priority,
    approxValueInr: p.approx_price === '' ? null : p.approx_price,
    // '' means unknown, which is not 0%.
    closingPercent: p.closing_probability_percent === '' ? null : p.closing_probability_percent,
    expectedClosingDate: p.expected_closing_date || null,
    // A typed-in owner that resolves to nobody is a login name: not shown.
    salesPerson: p.sales_person_name && p.sales_person_name !== p.sales_person && p.sales_person_name !== p.created_by ? text(p.sales_person_name) : null,
    href: HREF.sales_project(p.id)
  };
}

// ---------- search_sales_projects ----------

const isoDate = z.iso.date();
const searchSchema = z.object({
  text: z.string().trim().max(100).optional().describe('Project, client, company or contact name to search for'),
  stage: z.enum(PROJECT_STAGES).optional(),
  status: z.enum(['active', 'on_hold', 'won', 'lost']).optional().describe('Leave out for open projects (won and lost are hidden, as on the screen)'),
  closingFrom: isoDate.optional().describe('Expected closing date, inclusive'),
  closingTo: isoDate.optional().describe('Expected closing date, inclusive'),
  limit: z.number().int().min(1).max(20).default(10)
});

export const searchSalesProjects: ChatTool<typeof searchSchema> = {
  name: 'search_sales_projects',
  description:
    'Sales projects (deals) the user may see on the Project Dashboard, newest first, with optional filters. Won and lost ones appear only when asked for by status or with a closing date range. Not TMS projects.',
  module: 'projects',
  opensWith: ['projects'],
  schema: searchSchema,
  async run(ctx, input) {
    if (!(await mayUseModule(ctx.viewer, 'projects'))) return noAccess(ctx, 'search_sales_projects');
    const includeClosed = closedProjectsVisible({ statusFilter: input.status, dateFilterActive: !!(input.closingFrom || input.closingTo) });
    const { projects, total } = await projectStore.listFiltered(ctx.viewer.username, ctx.viewer.userId, {
      search: input.text || undefined,
      stage: input.stage,
      status: input.status as ProjectStatus | undefined,
      closingFrom: input.closingFrom,
      closingTo: input.closingTo,
      includeClosed,
      page: 1,
      pageSize: input.limit
    });
    const items = projects.map(projectItem);
    return {
      data: { asOf: ctx.asOf, shown: items.length, total, wonAndLostIncluded: includeClosed, items },
      refs: projects.map(card),
      summary: { name: 'search_sales_projects', count: items.length, total }
    };
  }
};

// ---------- get_sales_project ----------

const getSchema = z.object({ projectId: z.guid() });

export const getSalesProject: ChatTool<typeof getSchema> = {
  name: 'get_sales_project',
  description: 'One sales project in detail (people, dates, last remark), by the id returned from search_sales_projects or a follow-up tool.',
  module: 'projects',
  opensWith: ['projects'],
  schema: getSchema,
  async run(ctx, input) {
    if (!(await mayUseModule(ctx.viewer, 'projects'))) return noAccess(ctx, 'get_sales_project');
    const project = await findProjectById(input.projectId);
    // Same answer for "does not exist" and "not yours": existence is not revealed.
    if (!project || !(await canAccessProject(ctx.viewer.username, project))) {
      return { data: { asOf: ctx.asOf, notFound: true }, refs: [], summary: { name: 'get_sales_project', count: 0, total: 0 } };
    }
    const last = (await listLastRemarks([project.id]))[project.id];
    return {
      data: {
        asOf: ctx.asOf,
        project: {
          ...projectItem(project),
          projectLead: project.project_lead_name ? text(project.project_lead_name) : null,
          technicalPeople: project.assigned_technical_people.slice(0, 10).map((p) => text(p.name)),
          departments: project.departments,
          nextFollowUpDate: project.next_follow_up_date || null,
          createdOn: istDay(project.created_at),
          updatedOn: istDay(project.updated_at),
          lastRemark: last ? { on: istDay(last.at), text: text(last.remark, 500) } : null
        }
      },
      refs: [card(project)],
      summary: { name: 'get_sales_project', count: 1, total: 1 }
    };
  }
};

export const PROJECT_TOOLS = [searchSalesProjects, getSalesProject] as ChatTool[];
