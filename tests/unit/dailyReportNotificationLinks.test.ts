import { beforeEach, describe, expect, it, vi } from 'vitest';

// A daily report notification must open the same page as the button in the
// email sent with it. It used to drop the date, so "yesterday's report is
// missing" opened today's empty form.

const rows = vi.hoisted(() => ({ current: {} as Record<string, Record<string, string> | null> }));
vi.mock('../../lib/db', () => {
  const model = (name: string) => ({ findByPk: async () => (rows.current[name] ? { get: () => rows.current[name] } : null) });
  return {
    isUuid: () => true,
    sequelize: {},
    db: new Proxy({}, { get: (_t, name: string) => model(name) })
  };
});

import { resolveActionableNotifications } from '../../lib/notificationResolver';

const ID = '11111111-1111-4111-8111-111111111111';
async function linkFor(entity_type: string, type: string): Promise<string | undefined> {
  const [open] = await resolveActionableNotifications([{ entity_type, entity_id: ID, type }] as never);
  return open?.href;
}

beforeEach(() => {
  const day = { report_date: '2026-12-28' };
  rows.current = {
    DailyReport: day,
    DailyReportWarning: day,
    DailyReportNotificationEvent: day,
    DailyReportLeaveClaim: day,
    DailyReportEditRequest: day,
    DailyReportEscalation: { employee_id: 'emp-1', month_key: '2026-12' }
  };
});

describe('daily report notification links', () => {
  const own = '/daily-reports?date=2026-12-28';
  it.each([
    ['daily_report_warning', 'daily_report_warning', own],
    ['daily_report_warning', 'daily_report_zero_total_warning', own],
    ['daily_report_reminder', 'daily_report_reminder', own],
    ['daily_report_reminder', 'daily_report_reminder_final', own],
    ['daily_report', 'daily_report_auto_submitted', own],
    ['daily_report', 'daily_report_filed_for_you', own],
    ['daily_report', 'daily_report_submitted', `/daily-reports?tab=team&date=2026-12-28&report=${ID}`],
    ['daily_report_leave_claim', 'daily_report_leave_claim', `/hr/daily-reports?tab=leave&claim=${ID}`],
    ['daily_report_leave_claim', 'daily_report_leave_decision', own],
    ['daily_report_leave_claim', 'daily_report_leave_marked', own],
    ['daily_report_edit_request', 'daily_report_edit_request', `/daily-reports?tab=team&date=2026-12-28&editRequest=${ID}`],
    ['daily_report_edit_request', 'daily_report_edit_decision', own],
    ['daily_report_escalation', 'daily_report_escalation', '/hr/daily-reports?tab=warnings&employee=emp-1&month=2026-12'],
    ['daily_report_escalation', 'daily_report_escalation_action_pending', '/hr/daily-reports?tab=warnings&month=2026-12']
  ])('%s / %s', async (entity, type, href) => {
    expect(await linkFor(entity, type)).toBe(href);
  });

  it('hides a notification whose record is gone', async () => {
    rows.current = {};
    for (const entity of ['daily_report', 'daily_report_warning', 'daily_report_reminder', 'daily_report_leave_claim', 'daily_report_edit_request', 'daily_report_escalation']) {
      expect(await linkFor(entity, entity)).toBeUndefined();
    }
  });
});
