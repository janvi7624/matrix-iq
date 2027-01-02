import type { z } from 'zod';
import type { ChatViewer } from '../chatViewer';
import { prepareFreeText } from '../../../ai/chat/redact';
import { CHAT_SCREENS, isChatScreen } from '../../screens';

export interface ToolContext {
  viewer: ChatViewer;
  /** IST yyyy-mm-dd */
  today: string;
  /** Asia/Kolkata timestamp with offset (istTimestamp). */
  asOf: string;
  /** This request's own cookie and the role in it, for look_up: it reads each screen as this person. */
  session?: { cookie: string; role: string };
}

export interface ToolItemRef {
  type: 'general_task' | 'tms_task' | 'lead' | 'sales_project' | 'screen' | 'module';
  /** The record's id; for 'screen', its key in lib/chat/screens.ts; for 'module', its module_config key. */
  id: string;
}

/** A record card. Title is masked and clipped; href is built here, never by the model. */
export interface ChatRecord extends ToolItemRef {
  title: string;
  href: string;
}

export const recordKey = (r: ToolItemRef) => `${r.type}:${r.id}`;

export interface ToolResult {
  /** Sent to the model, wrapped as {"data": ...}. Field-allowlisted. */
  data: Record<string, unknown>;
  /** Cards for the 'records' event. Only type + id are stored, for "open the second one". */
  refs: ChatRecord[];
  /** Names + counts only, for chat_messages.tools_used. */
  summary: { name: string; count: number; total: number | null };
}

export interface ChatTool<S extends z.ZodObject = z.ZodObject> {
  name: string;
  description: string;
  /** 'screens' = look_up, which has one switch per screen. 'guide' = find_module, always offered. */
  module: 'tasks' | 'leads' | 'projects' | 'screens' | 'guide' | 'custom';
  /** Offered only when one of these openChatModules() keys is open to the user. run() still checks for itself. */
  opensWith: readonly string[];
  /** Names this tool saves with an answer, when not its own name. */
  covers?: readonly string[];
  schema: S;
  run(ctx: ToolContext, input: z.infer<S>): Promise<ToolResult>;
}

/** Server-built links; the model never constructs a URL. */
export const HREF = {
  general_task: (id: string) => `/my-tasks/${id}`,
  team_task: () => `/team-tasks`,
  tms_task: (id: string) => `/tms/tasks/${id}`,
  lead: (id: string) => `/leads?focus=${id}`,
  sales_project: (id: string) => `/projects/${id}`,
  screen: (id: string) => (isChatScreen(id) ? CHAT_SCREENS[id].href : '/'),
  /** Module cards carry the live href from Module Manager (moduleGuide.ts moduleCard). */
  module: () => '/'
};

export function recordCard(type: ToolItemRef['type'], id: string, title: string, sourceModule?: string): ChatRecord {
  const href = type === 'general_task' ? (sourceModule === 'team' ? HREF.team_task() : HREF.general_task(id)) : HREF[type](id);
  return { type, id, title: prepareFreeText(title, 160) || 'Untitled', href };
}

export const leadTitle = (name: string, company: string) => [name, company].filter(Boolean).join(' · ') || 'Lead';

export const projectTitle = (p: { project_name?: string; company?: string; client_name?: string }) => p.project_name || p.company || p.client_name || 'Untitled deal';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** An instant as Asia/Kolkata time, e.g. 2026-12-26T14:05:00+05:30. India has no daylight saving. */
export function istTimestamp(at: Date = new Date()): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 19) + '+05:30';
}

/** The Asia/Kolkata calendar date of an instant, or null. */
export function istDay(at: string | Date | null | undefined): string | null {
  const d = at ? new Date(at) : null;
  return d && !Number.isNaN(d.getTime()) ? istTimestamp(d).slice(0, 10) : null;
}

export function istToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
