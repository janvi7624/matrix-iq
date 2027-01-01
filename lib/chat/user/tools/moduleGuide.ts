import { z } from 'zod';
import { listVisibleModules } from '../../../moduleConfigStore';
import type { ModuleConfigRecord } from '../../../types';
import { isUserADepartmentManager } from '../../../departmentStore';
import { isProductManager } from '../../../productManagerStore';
import { resolvePartnerStakeholder } from '../../../partnerWorkspaceAccess';
import { prepareFreeText } from '../../../ai/chat/redact';
import { CHAT_SCREEN_KEYS, CHAT_SCREENS } from '../../screens';
import { moduleViewer, type ChatViewer } from '../chatViewer';
import type { ChatRecord, ChatTool, ToolContext, ToolResult } from './types';

// find_module: the map of MatrixIQ. Every module this person can open right
// now — read live from Module Manager, so a new or custom module shows up here
// the moment it is switched on, with no code change. The list goes through
// listVisibleModules: the same role, department, named-person, organization
// and plan rules as the sidebar. It holds names, descriptions and links ONLY,
// never records: record data stays with look_up and the other tools, which
// read each screen field by field through an allowlist.

export const FIND_MODULE = 'find_module';
/** Always in openChatModules(): it only repeats what the person's own menu shows. */
export const MODULE_GUIDE_KEY = 'module-guide';

/** Chat-readable module keys -> the topic that reads them. */
const READ_BY: Record<string, string> = {
  'my-tasks': 'my-tasks',
  'team-tasks': 'team-tasks',
  'tms-tasks': 'tms-tasks',
  leads: 'leads',
  'follow-ups': 'follow-ups',
  projects: 'projects',
  ...Object.fromEntries(CHAT_SCREEN_KEYS.flatMap((s) => CHAT_SCREENS[s].modules.map((m) => [m, s])))
};

/** A link is kept only if it is a path inside MatrixIQ. */
export const safeHref = (href: string): string | null => (/^\/(?![/\\])[\w\-/.?=&%]*$/.test(href) ? href : null);

export async function modulesFor(viewer: ChatViewer): Promise<ModuleConfigRecord[]> {
  const [isDeptManager, pm, stakeholder] = await Promise.all([isUserADepartmentManager(viewer.username), isProductManager(viewer.userId), resolvePartnerStakeholder(viewer.userId)]);
  return listVisibleModules({ ...moduleViewer(viewer, isDeptManager), isProductManager: pm, isPartnerStakeholder: stakeholder });
}

export const moduleCard = (m: ModuleConfigRecord): ChatRecord | null => {
  const href = safeHref(m.href);
  return href ? { type: 'module', id: m.key, title: prepareFreeText(`Open ${m.label}`, 160) || 'Open', href } : null;
};

const flat = (v: string) => v.toLowerCase().replace(/[_\s\-·›>/]+/g, ' ').trim();

export function findModuleTool(open: string[]): ChatTool {
  const schema = z.object({
    query: z.string().trim().max(80).optional().describe('What the user wants to do or find, in a few words (e.g. "hiring", "apply leave", "delivery challan"). Leave out to list every module'),
    limit: z.number().int().min(1).max(100).default(12)
  });
  const tool: ChatTool<typeof schema> = {
    name: FIND_MODULE,
    description:
      'Lists the MatrixIQ modules (screens) this user can open: name, menu section, what it is for, and whether you can read its records. Use it for "where do I…", "how do I…", "which screen…", "what modules do I have", and for any topic you cannot look up. It never returns records.',
    module: 'guide',
    opensWith: [MODULE_GUIDE_KEY],
    schema,
    run: (ctx, input) => findModule(ctx, input, open)
  };
  return tool as unknown as ChatTool;
}

export async function findModule(ctx: ToolContext, input: { query?: string; limit: number }, open: string[]): Promise<ToolResult> {
  const all = (await modulesFor(ctx.viewer)).filter((m) => safeHref(m.href));
  const words = flat(input.query ?? '').split(' ').filter((w) => w.length > 1);
  const score = (m: ModuleConfigRecord) => {
    const name = flat(`${m.label} ${m.key}`);
    const rest = flat(`${m.section} ${m.desc}`);
    return words.reduce((n, w) => n + (name.includes(w) ? 3 : rest.includes(w) ? 1 : 0), 0);
  };
  const ranked = words.length ? all.map((m) => ({ m, s: score(m) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.m) : all;
  const items = ranked.slice(0, input.limit);
  return {
    data: {
      asOf: ctx.asOf,
      totalModulesYouCanOpen: all.length,
      matching: ranked.length,
      shown: items.length,
      modules: items.map((m) => ({
        name: prepareFreeText(m.label, 80),
        section: prepareFreeText(m.section, 40),
        whatItIsFor: prepareFreeText(m.desc, 240) || null,
        chatCanReadRecords: !!READ_BY[m.key] && open.includes(READ_BY[m.key])
      }))
    },
    refs: items.map(moduleCard).filter((c): c is ChatRecord => !!c),
    summary: { name: FIND_MODULE, count: items.length, total: ranked.length }
  };
}
