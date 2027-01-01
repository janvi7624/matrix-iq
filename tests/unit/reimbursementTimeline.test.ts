import { describe, it, expect } from 'vitest';
import { reimbursementTimeline } from '../../lib/reimbursementTimeline';

type Sheet = Parameters<typeof reimbursementTimeline>[0];
const D = '2026-12-22T09:22:00.000Z';
const sheet = (over: Partial<Sheet>): Sheet => ({
  status: 'submitted', creator_name: 'QA_TEST_ Employee', submitted_at: D,
  manager_name: null, manager_action_at: null, manager_remarks: null,
  hr_reviewer_name: null, hr_reviewed_at: null, hr_remarks: null,
  accounts_handler_name: null, accounts_completed_at: null, payment_reference: null, ...over
});
const states = (over: Partial<Sheet>) => reimbursementTimeline(sheet(over)).map((s) => s.state);
const manager = { manager_name: 'QA_TEST_ Manager', manager_action_at: D };
const hr = { hr_reviewer_name: 'QA_TEST_ HR', hr_reviewed_at: D };

describe('reimbursementTimeline', () => {
  it('follows the status through the normal route', () => {
    expect(reimbursementTimeline(sheet({ status: 'draft' }))).toEqual([]);
    expect(states({ status: 'submitted' })).toEqual(['done', 'current', 'later', 'later']);
    expect(states({ status: 'manager_approved', ...manager })).toEqual(['done', 'done', 'current', 'later']);
    expect(states({ status: 'hr_approved', ...manager, ...hr })).toEqual(['done', 'done', 'done', 'current']);
    expect(states({ status: 'payment_done', ...manager, ...hr, accounts_completed_at: D })).toEqual(['done', 'done', 'done', 'done']);
  });

  it('a missing submit date is not a pending step', () => {
    const steps = reimbursementTimeline(sheet({ status: 'hr_approved', submitted_at: null, ...hr }));
    expect(steps.map((s) => s.state)).toEqual(['done', 'skipped', 'done', 'current']);
    expect(steps[3].headline).toBe('Waiting for Accounts to pay');
  });

  it('changes asked by HR is not an approval', () => {
    const steps = reimbursementTimeline(sheet({ status: 'hr_change_requested', ...manager, ...hr, hr_remarks: 'Bill missing' }));
    expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'returned', 'later']);
    expect(steps[2]).toMatchObject({ headline: 'Sent back to QA_TEST_ Employee for changes', note: '“Bill missing”' });
  });

  it('a resubmitted sheet does not show the last round\'s approvals', () => {
    const steps = reimbursementTimeline(sheet({ status: 'submitted', ...manager, ...hr }));
    expect(steps.map((s) => s.state)).toEqual(['done', 'current', 'later', 'later']);
    expect(steps.slice(1).every((s) => !s.at && !s.by)).toBe(true);
  });

  it('a manager whose account is gone still counts as an approval', () => {
    expect(states({ status: 'hr_approved', manager_action_at: D, ...hr })).toEqual(['done', 'done', 'done', 'current']);
  });
});
