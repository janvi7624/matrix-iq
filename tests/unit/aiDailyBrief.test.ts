import { describe, expect, it, vi } from 'vitest';

const st = vi.hoisted(() => ({ notify: vi.fn() }));
const L = '33333333-3333-4333-8333-333333333333';
const row = (o: Record<string, unknown>) => ({ get: (k: string) => o[k] });
vi.mock('../../lib/db', () => ({
  isUuid: () => true,
  db: {
    LeadAiAssessment: { findAll: async () => [row({ lead_id: L, score_band: 'hot' })] },
    Lead: { findAll: async () => [row({ id: L, assigned_to_id: 'u1', created_by: 'u2' })] },
    User: { findAll: async () => [row({ id: 'u1', username: 'qa_test' })] },
    Notification: { findAll: async () => [] }
  }
}));
vi.mock('../../lib/notificationStore', () => ({ notifyUsers: st.notify }));

import { sendDailyAiBrief } from '../../lib/ai/dailyBrief';
import { resolveActionableNotifications } from '../../lib/notificationResolver';

describe('daily "leads to call" message', () => {
  it('carries a real id, so it can be stored, and opens the dashboard', async () => {
    expect(await sendDailyAiBrief(new Date('2026-01-05T06:00:00Z'))).toEqual({ notified: 1, skipped: '' });
    const [to, n] = st.notify.mock.calls[0];
    expect(to).toEqual(['qa_test']);
    expect(n.entityId).toBe(L);
    const [open] = await resolveActionableNotifications([{ entity_type: n.entityType, entity_id: n.entityId }] as never);
    expect(open.href).toBe('/');
  });
  it('waits until 9 AM in India', async () => {
    expect((await sendDailyAiBrief(new Date('2026-01-05T03:00:00Z'))).notified).toBe(0);
  });
});
