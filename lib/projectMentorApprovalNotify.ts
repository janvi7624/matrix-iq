import { db } from './db';
import { notifyUsers } from './notificationStore';
import { sendProjectLifecycleEmail } from './email/notifications';
import type { ProjectRecord } from './types';

// Server-only: tells the Project Lead / Mentor a project is waiting for their
// approval. Never throws — a failed notification must not fail the save.
//
// In-app AND email: the in-app bell alone meant a lead who was not in the
// app that day did not learn a project was blocked on them until somebody
// chased it by hand. The same email goes out when someone presses Remind
// (app/api/projects/[id]/mentor-approve/remind), so both arrive looking the
// same and carry the project's own link.
export async function notifyMentorApprovalNeeded(project: ProjectRecord, requestedByName: string): Promise<void> {
  try {
    if (!project.project_lead_id) return;
    const lead = await db.User.findByPk(project.project_lead_id, { attributes: ['username', 'name', 'email'] });
    const username = lead?.get('username') as string | undefined;
    if (!username) return;
    const projectLabel = project.client_name || project.company || 'a project';
    await notifyUsers([username], {
      title: 'Project waiting for your approval',
      body: `${requestedByName} created ${projectLabel} with you as Project Lead / Mentor. Approve it so it can be closed later.`,
      type: 'project_mentor_approval',
      entityType: 'project',
      entityId: project.id
    });
    const email = lead?.get('email') as string | undefined;
    if (email) {
      void sendProjectLifecycleEmail({
        email,
        name: (lead?.get('name') as string) || username,
        event: 'mentor_approval_pending',
        projectLabel,
        detail: `Raised by ${requestedByName}`,
        projectId: project.id,
        projectKind: 'sales'
      });
    }
  } catch (error) {
    console.error('[projects] mentor approval notification failed:', error instanceof Error ? error.message : error);
  }
}
