import { generalTaskStore, canAccessGeneralTaskRow } from '../../generalTaskStore';
import { tmsTaskStore, canAccessTask } from '../../tmsTaskStore';
import { canViewLead } from '../../leadStore';
import { mayUseModule } from './tools/moduleGate';
import { asTmsViewer, asViewerContext, type ChatViewer } from './chatViewer';

// Optional {type, id} page context. Shown to the model ONLY after the same
// access check the record's own screen uses; otherwise silently dropped.
// sales_project contexts are dropped until that module ships.
export async function checkPageContext(viewer: ChatViewer, page: { type: string; id: string }): Promise<{ type: string; id: string } | null> {
  try {
    if (page.type === 'general_task') {
      const task = await generalTaskStore.findById(page.id);
      return task && (task.assignee_id === viewer.userId || (await canAccessGeneralTaskRow(asViewerContext(viewer), task))) ? page : null;
    }
    if (page.type === 'tms_task') {
      const task = await tmsTaskStore.findById(page.id);
      return task && (await canAccessTask(asTmsViewer(viewer), task)) ? page : null;
    }
    if (page.type === 'lead') {
      return (await mayUseModule(viewer, 'leads')) && (await canViewLead(viewer.username, page.id)) ? page : null;
    }
  } catch {
    return null;
  }
  return null;
}
