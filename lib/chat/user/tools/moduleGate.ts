import { isModuleAccessAllowed } from '../../../moduleConfigStore';
import { isUserADepartmentManager } from '../../../departmentStore';
import { requireTeamTasksModule } from '../../../teamTasksAccess';
import { FOLLOW_UP_SHEET_MODULE_KEY } from '../../../salesFollowUpSheet';
import { canUsePoRegister } from '../../../poRegisterGuard';
import { resolvePartnerStakeholder } from '../../../partnerWorkspaceAccess';
import { CHAT_SCREEN_KEYS, CHAT_SCREENS, type ChatModuleSwitches, type ChatScreenKey } from '../../screens';
import { asViewerContext, moduleViewer, type ChatViewer } from '../chatViewer';

/** The screen's own module gate, for the DB-built viewer (department always passed). */
export async function mayUseModule(viewer: ChatViewer, key: string): Promise<boolean> {
  const isDeptManager = await isUserADepartmentManager(viewer.username);
  // Partners are opened by involvement, not by role.
  const isPartnerStakeholder = key === 'partner-workspace' ? await resolvePartnerStakeholder(viewer.userId) : undefined;
  return isModuleAccessAllowed(key, { ...moduleViewer(viewer, isDeptManager), isPartnerStakeholder });
}

/** Any one of the screen's modules is enough, as in the menu. The PO Register is also limited to its own team. */
export async function mayOpenScreen(viewer: ChatViewer, screen: ChatScreenKey): Promise<boolean> {
  if (screen === 'po_register' && !(await canUsePoRegister(asViewerContext(viewer)))) return false;
  for (const key of CHAT_SCREENS[screen].modules) if (await mayUseModule(viewer, key)) return true;
  return false;
}

const TOOL_MODULES: { key: string; switch: 'tasks' | 'leads' | 'projects' }[] = [
  { key: 'my-tasks', switch: 'tasks' },
  { key: 'tms-tasks', switch: 'tasks' },
  { key: 'leads', switch: 'leads' },
  { key: FOLLOW_UP_SHEET_MODULE_KEY, switch: 'leads' },
  { key: 'projects', switch: 'projects' }
];

/** Module and screen keys the chat may use for this user right now: switched on for chat AND open to them. */
export async function openChatModules(viewer: ChatViewer, enabled: Partial<ChatModuleSwitches>): Promise<string[]> {
  const open: string[] = [];
  for (const m of TOOL_MODULES) if (enabled[m.switch] && (await mayUseModule(viewer, m.key))) open.push(m.key);
  if (enabled.tasks && (await requireTeamTasksModule(asViewerContext(viewer)))) open.push('team-tasks');
  for (const s of CHAT_SCREEN_KEYS) if (enabled[s] && (await mayOpenScreen(viewer, s))) open.push(s);
  if (enabled.custom_modules) {
    const { listCustomModules } = await import('../../../customModuleStore');
    let any = false;
    for (const m of await listCustomModules()) if (m.enabled && (await mayUseModule(viewer, `custom:${m.key}`))) {
      open.push(`custom:${m.key}`);
      any = true;
    }
    if (any) open.push('custom_modules');
  }
  // The module guide only names what this person's own menu shows, so it comes
  // with chat; with nothing else open, chat stays off for them as before.
  if (open.length) open.push('module-guide');
  return open;
}
