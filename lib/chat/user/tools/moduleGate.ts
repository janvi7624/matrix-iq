import { isModuleAccessAllowed } from '../../../moduleConfigStore';
import { isUserADepartmentManager } from '../../../departmentStore';
import { moduleViewer, type ChatViewer } from '../chatViewer';

/** The screen's own module gate, for the DB-built viewer (department always passed). */
export async function mayUseModule(viewer: ChatViewer, key: string): Promise<boolean> {
  const isDeptManager = await isUserADepartmentManager(viewer.username);
  return isModuleAccessAllowed(key, moduleViewer(viewer, isDeptManager));
}
