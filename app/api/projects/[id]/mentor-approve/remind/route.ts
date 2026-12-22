import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { findProjectById } from '@/lib/projectStore';
import { apiErrorResponse } from '@/lib/apiError';
import { isMentorApprovalPending } from '@/lib/projectMentorApproval';
import { findUserById } from '@/lib/userStore';
import { notifyUsers } from '@/lib/notificationStore';
import { sendProjectLifecycleEmail } from '@/lib/email/notifications';

// "Remind the Project Lead / Mentor to approve this."
//
// The sales side could see the project was stuck behind an approval but had
// no way to ask for it other than walking over — this is that ask, in app
// and by email, with the project's own link in it.
//
// Deliberately NOT rate-limited in the database: a reminder is one
// notification to one person, the button disables itself after a send for
// the rest of the page's life (components/ProjectDetailView.tsx), and a
// per-project cooldown table would be more machinery than a nudge warrants.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  try {
    const project = await findProjectById(id);
    if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    if (!isMentorApprovalPending(project)) {
      return NextResponse.json({ error: 'This project is not waiting for approval' }, { status: 400 });
    }

    // Anyone actually on this project may nudge, plus admins. Not the whole
    // company: a reminder is a message to a named person, and "who can poke
    // this manager" should track who the project belongs to.
    const isOnProject =
      project.created_by === viewer.username ||
      project.sales_person === viewer.username ||
      project.project_lead_id === viewer.userId;
    const isAdmin = viewer.role === 'admin' || viewer.role === 'superadmin';
    if (!isOnProject && !isAdmin) {
      return NextResponse.json({ error: 'Forbidden — only someone on this project can send this reminder' }, { status: 403 });
    }

    const lead = project.project_lead_id ? await findUserById(project.project_lead_id) : null;
    if (!lead) {
      return NextResponse.json({ error: 'This project has no Project Lead / Mentor set — an admin can approve it instead.' }, { status: 400 });
    }
    if (lead.status !== 'active') {
      return NextResponse.json({ error: `${lead.name} is no longer active — an admin can approve this project instead.` }, { status: 400 });
    }
    if (lead.username === viewer.username) {
      return NextResponse.json({ error: 'You are the Project Lead / Mentor on this project — approve it rather than reminding yourself.' }, { status: 400 });
    }

    const projectLabel = project.client_name || project.company || 'a project';
    await notifyUsers([lead.username], {
      title: 'Approval needed — Project Lead / Mentor',
      body: `${viewer.name || viewer.username} is waiting on your approval for ${projectLabel}. It can't be closed as won, lost or put on hold until you approve it.`,
      type: 'project_mentor_approval_reminder',
      entityType: 'project',
      entityId: id
    });
    if (lead.email) {
      void sendProjectLifecycleEmail({
        email: lead.email,
        name: lead.name,
        event: 'mentor_approval_pending',
        projectLabel,
        detail: `Reminder sent by ${viewer.name || viewer.username}`,
        projectId: id,
        projectKind: 'sales'
      });
    }

    return NextResponse.json({ ok: true, remindedName: lead.name || lead.username });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
