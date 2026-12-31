import { findUserByUsername, listUsers } from './userStore';
import { notifyUsers } from './notificationStore';
import { sendDemoLifecycleEmail } from './email/notifications';
import { DemoScheduleRecord } from './types';

/**
 * Tell the right people a demo has cleared BOTH approvals.
 *
 * Shared by the manager-approval route and, when Demo Approval Sync is on, the
 * technical-approval route — which now completes the chain by itself. Keeping
 * one copy means the two paths cannot drift into notifying different people.
 */
export async function notifyDemoApproved(opts: {
  id: string;
  demo: DemoScheduleRecord;
  byUsername: string;
  assignedPersonUsername?: string;
  /** The assigned person's approving manager(s). */
  managerUsernames?: string[];
}): Promise<void> {
  const { id, demo, byUsername } = opts;

  // Everyone on the request — salesperson, tech person and manager(s) — hears
  // who approved it and when it is scheduled, the approver included.
  await emailApprovalToParticipants(opts);

  // A virtual demo is not Back Office's business: there is no challan to
  // raise, nothing to dispatch and nothing to take back, so telling them it
  // is "ready for Back Office" would be a false task. The people who will
  // actually run the demo are told instead.
  if (demo.mode === 'virtual') {
    const runners = [demo.created_by, opts.assignedPersonUsername].filter(
      (name): name is string => !!name && name !== byUsername
    );
    if (!runners.length) return;
    await notifyUsers(Array.from(new Set(runners)), {
      title: 'Virtual demo approved',
      body: `${demo.client_name}${demo.company ? ` (${demo.company})` : ''} — approved by ${byUsername}. No material is being sent; mark it completed once the demo is done.`,
      type: 'demo_ready_for_demo',
      entityType: 'demo',
      entityId: id
    });
    return;
  }

  const users = await listUsers();
  const backofficeUsers = users.filter(
    (u) => u.status === 'active' && (u.role === 'backoffice' || u.department === 'Back Office')
  );
  if (!backofficeUsers.length) return;
  await notifyUsers(
    backofficeUsers.map((u) => u.username),
    {
      title: 'Demo request ready for Back Office',
      body: `${demo.client_name}${demo.company ? ` (${demo.company})` : ''} — approved by ${byUsername}`,
      type: 'demo_backoffice_ready',
      entityType: 'demo',
      entityId: id
    }
  );
  backofficeUsers.forEach((u) => {
    if (!u.email) return;
    void sendDemoLifecycleEmail({
      name: u.name,
      email: u.email,
      event: 'backoffice_ready',
      clientName: demo.client_name,
      company: demo.company,
      scheduledAt: demo.scheduled_at,
      detail: `Approved by ${byUsername}`
    });
  });
}

async function emailApprovalToParticipants(opts: {
  demo: DemoScheduleRecord;
  byUsername: string;
  assignedPersonUsername?: string;
  managerUsernames?: string[];
}): Promise<void> {
  const { demo, byUsername } = opts;
  const usernames = Array.from(new Set(
    [demo.created_by, opts.assignedPersonUsername, ...(opts.managerUsernames ?? [])].filter((u): u is string => !!u)
  ));
  const approver = await findUserByUsername(byUsername).catch(() => undefined);
  const approverName = approver?.name || byUsername;
  const people = await Promise.all(usernames.map((u) => findUserByUsername(u).catch(() => undefined)));
  for (const p of people) {
    if (!p?.email || p.status !== 'active') continue;
    void sendDemoLifecycleEmail({
      name: p.name,
      email: p.email,
      event: 'approved',
      clientName: demo.client_name,
      company: demo.company,
      scheduledAt: demo.scheduled_at,
      detail: `Approved by ${approverName}`
    });
  }
}
