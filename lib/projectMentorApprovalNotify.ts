import { db } from './db';
import { notifyUsers } from './notificationStore';
import type { ProjectRecord } from './types';

// Server-only: tells the Project Lead / Mentor a project is waiting for their
// approval. Never throws — a failed notification must not fail the save.
export async function notifyMentorApprovalNeeded(project: ProjectRecord, requestedByName: string): Promise<void> {
  try {
    if (!project.project_lead_id) return;
    const lead = await db.User.findByPk(project.project_lead_id, { attributes: ['username'] });
    const username = lead?.get('username') as string | undefined;
    if (!username) return;
    await notifyUsers([username], {
      title: 'Project waiting for your approval',
      body: `${requestedByName} created ${project.client_name || project.company || 'a project'} with you as Project Lead / Mentor. Approve it so it can be closed later.`,
      type: 'project_mentor_approval',
      entityType: 'project',
      entityId: project.id
    });
  } catch (error) {
    console.error('[projects] mentor approval notification failed:', error instanceof Error ? error.message : error);
  }
}
