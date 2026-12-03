import { notifyUsers } from './notificationStore';
import type { DemoScheduleRecord } from './types';

// "Your demo is done — fill the report." Sent to the sales person (and the
// assigned rep) when a demo is marked completed, and again when its DC is
// closed if the outcome is still empty. The notification opens Demo
// Schedule with the report pop-up already up (entityType 'demo_report' →
// /demo-schedule?report=<id>, lib/notificationResolver.ts), so nobody has to
// hunt for the page.
export async function notifyDemoReportDue(demo: DemoScheduleRecord, actor: string, stage: 'completed' | 'dc_closed'): Promise<void> {
  if (demo.outcome) return;
  const to = Array.from(new Set([demo.created_by, demo.assigned_rep].filter((u): u is string => !!u && u !== actor)));
  if (!to.length) return;
  await notifyUsers(to, {
    title: stage === 'dc_closed' ? 'Demo closed — fill the demo report' : 'Demo done — tell us how it went',
    body: `${demo.client_name}${demo.company ? ` (${demo.company})` : ''} — tap to fill the outcome (takes 1 minute).`,
    type: 'demo_report_due',
    entityType: 'demo_report',
    entityId: demo.id
  });
}
