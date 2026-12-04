import { describe, expect, it } from 'vitest';
import { FOLLOW_UP_IDLE_DAYS, latestActivity, planFollowUpReminders } from '../../lib/projectFollowUpReminder';

const NOW = new Date('2026-12-04T05:00:00.000Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

const deal = (id: string, idle: number, extra: Partial<{ status: string; ownerId: string | null }> = {}) => ({
  id,
  status: 'active',
  ownerId: 'sales-1',
  lastActivity: daysAgo(idle),
  ...extra
});

describe('planFollowUpReminders', () => {
  it('waits the full seven days before the first reminder', () => {
    expect(FOLLOW_UP_IDLE_DAYS).toBe(7);
    const plan = planFollowUpReminders([deal('a', 6), deal('b', 7)], new Set(), NOW);
    expect(plan.get('sales-1')?.map((d) => d.project.id)).toEqual(['b']);
  });

  it('reminds only open deals — never Won or Lost', () => {
    const plan = planFollowUpReminders(
      [deal('active', 10), deal('hold', 10, { status: 'on_hold' }), deal('won', 30, { status: 'won' }), deal('lost', 30, { status: 'lost' })],
      new Set(),
      NOW
    );
    expect(plan.get('sales-1')?.map((d) => d.project.id).sort()).toEqual(['active', 'hold']);
  });

  it('skips a deal already reminded within the window, so it repeats weekly at most', () => {
    const plan = planFollowUpReminders([deal('a', 12), deal('b', 9)], new Set(['a']), NOW);
    expect(plan.get('sales-1')?.map((d) => d.project.id)).toEqual(['b']);
  });

  it('groups by sales person, longest-idle first, and ignores ownerless deals', () => {
    const plan = planFollowUpReminders(
      [deal('a', 8), deal('b', 20), deal('c', 15, { ownerId: 'sales-2' }), deal('d', 30, { ownerId: null })],
      new Set(),
      NOW
    );
    expect(plan.get('sales-1')?.map((d) => [d.project.id, d.idleDays])).toEqual([['b', 20], ['a', 8]]);
    expect(plan.get('sales-2')?.map((d) => d.project.id)).toEqual(['c']);
    expect(plan.size).toBe(2);
  });
});

describe('latestActivity', () => {
  it('takes the newest of the edit, timeline and note times', () => {
    const created = daysAgo(40);
    expect(latestActivity(created, daysAgo(20), daysAgo(3), null).getTime()).toBe(daysAgo(3).getTime());
    expect(latestActivity(created, null, undefined).getTime()).toBe(created.getTime());
  });
});
