import type { z } from 'zod';
import type { ChatViewer } from '../chatViewer';

export interface ToolContext {
  viewer: ChatViewer;
  /** IST yyyy-mm-dd */
  today: string;
  asOf: string;
}

export interface ToolItemRef {
  type: 'general_task' | 'tms_task' | 'lead' | 'sales_project';
  id: string;
}

export interface ToolResult {
  /** Sent to the model, wrapped as {"data": ...}. Field-allowlisted. */
  data: Record<string, unknown>;
  /** Stored on the assistant message for "open the second one" (type + id only). */
  refs: ToolItemRef[];
  /** Names + counts only, for chat_messages.tools_used. */
  summary: { name: string; count: number; total: number | null };
}

export interface ChatTool<S extends z.ZodObject = z.ZodObject> {
  name: string;
  description: string;
  module: 'tasks' | 'leads' | 'projects';
  schema: S;
  run(ctx: ToolContext, input: z.infer<S>): Promise<ToolResult>;
}

/** Server-built links; the model never constructs a URL. */
export const HREF = {
  general_task: (id: string) => `/my-tasks/${id}`,
  team_task: () => `/team-tasks`,
  tms_task: (id: string) => `/tms/tasks/${id}`,
  lead: (id: string) => `/leads?focus=${id}`,
  sales_project: (id: string) => `/projects/${id}`
};

export function istToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
