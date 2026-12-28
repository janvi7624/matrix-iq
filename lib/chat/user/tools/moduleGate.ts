import { isModuleAccessAllowed } from '../../../moduleConfigStore';
import { isUserADepartmentManager } from '../../../departmentStore';
import { requireTeamTasksModule } from '../../../teamTasksAccess';
import { FOLLOW_UP_SHEET_MODULE_KEY } from '../../../salesFollowUpSheet';
import type { ChatSettings } from '../../../ai/chatSettings';
import { asViewerContext, moduleViewer, type ChatViewer } from '../chatViewer';

/** The screen's own module gate, for the DB-built viewer (department always passed). */
export async function mayUseModule(viewer: ChatViewer, key: string): Promise<boolean> {
  const isDeptManager = await isUserADepartmentManager(viewer.username);
  return isModuleAccessAllowed(key, moduleViewer(viewer, isDeptManager));
}

const TOOL_MODULES: { key: string; switch: keyof ChatSettings['modules'] }[] = [
  { key: 'my-tasks', switch: 'tasks' },
  { key: 'tms-tasks', switch: 'tasks' },
  { key: 'leads', switch: 'leads' },
  { key: FOLLOW_UP_SHEET_MODULE_KEY, switch: 'leads' },
  { key: 'projects', switch: 'projects' }
];

/** Module keys the chat may use for this user right now: switched on for chat AND open to them. */
export async function openChatModules(viewer: ChatViewer, enabled: ChatSettings['modules']): Promise<string[]> {
  const open: string[] = [];
  for (const m of TOOL_MODULES) if (enabled[m.switch] && (await mayUseModule(viewer, m.key))) open.push(m.key);
  if (enabled.tasks && (await requireTeamTasksModule(asViewerContext(viewer)))) open.push('team-tasks');
  return open;
}
