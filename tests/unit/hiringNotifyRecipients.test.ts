import { beforeEach, describe, expect, it, vi } from 'vitest';

// Who is alerted about a new application: HR always, the job's hiring manager
// only when they can actually open it.

let hiringManager: { id: string; username: string; role: string } | null = null;
let interviewer = false;
let managed: { id: string }[] = [];

vi.mock('../../lib/tenant/scoping', () => ({ sqlOrgId: vi.fn(async () => 'org-1') }));
vi.mock('../../lib/email/notifications', () => ({ sendHiringCandidateEmail: vi.fn() }));
vi.mock('../../lib/hiring/applicationStore', () => ({ logActivity: vi.fn(), applicationSummary: vi.fn() }));
const notifyUsers = vi.fn(async (..._args: unknown[]) => undefined);
vi.mock('../../lib/notificationStore', () => ({ notifyUsers: (...args: unknown[]) => notifyUsers(...args) }));
vi.mock('../../lib/departmentStore', () => ({
  listDepartmentManagers: vi.fn(async () => []),
  findHrManagers: vi.fn(() => [{ username: 'hr.head' }]),
  departmentsManagedBy: vi.fn(async () => managed)
}));
vi.mock('../../lib/hiring/db', () => ({
  str: (v: unknown) => String(v ?? ''),
  select: vi.fn(async (sql: string) => {
    if (sql.includes('hiring_interviewers')) return interviewer ? [{ one: 1 }] : [];
    return [{ id: 'u-hr', username: 'hr.user', role: 'hr' }, ...(hiringManager ? [hiringManager] : [])];
  })
}));

import { notifyNewApplication } from '../../lib/hiring/notify';

async function alerted(): Promise<string[]> {
  await notifyNewApplication('app-1', { candidate: 'QA_TEST', job_title: 'Technician', job_code: 'JOB-1', hiring_manager_id: hiringManager?.id ?? null, ai_score: null, ai_band: null });
  expect(notifyUsers).toHaveBeenCalledTimes(1);
  return notifyUsers.mock.calls[0][0] as string[];
}

beforeEach(() => {
  notifyUsers.mockClear();
  hiringManager = null;
  interviewer = false;
  managed = [];
});

describe('new application alert', () => {
  it('goes to HR when the job has no hiring manager', async () => {
    expect(await alerted()).toEqual(['hr.user', 'hr.head']);
  });

  it('skips a hiring manager who is an ordinary employee without Hiring access', async () => {
    hiringManager = { id: 'u-emp', username: 'employee', role: 'engineer' };
    expect(await alerted()).toEqual(['hr.user', 'hr.head']);
  });

  it('skips a hiring manager who can only open their own interviews', async () => {
    hiringManager = { id: 'u-emp', username: 'employee', role: 'engineer' };
    interviewer = true;
    expect(await alerted()).toEqual(['hr.user', 'hr.head']);
  });

  it('includes a hiring manager who manages a department', async () => {
    hiringManager = { id: 'u-mgr', username: 'dept.head', role: 'engineer' };
    managed = [{ id: 'dep-1' }];
    expect(await alerted()).toContain('dept.head');
  });

  it('includes a hiring manager who is an admin', async () => {
    hiringManager = { id: 'u-adm', username: 'the.admin', role: 'admin' };
    expect(await alerted()).toContain('the.admin');
  });
});
