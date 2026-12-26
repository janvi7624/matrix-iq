import { TASK_TOOLS } from './tasks';
import { LEAD_TOOLS } from './leads';
import { FOLLOW_UP_TOOLS } from './followUps';
import type { ChatTool } from './types';

/** Every user-mode tool. All read-only. The route keeps only those whose module is switched on. */
export const USER_TOOLS: ChatTool[] = [...TASK_TOOLS, ...LEAD_TOOLS, ...FOLLOW_UP_TOOLS];
