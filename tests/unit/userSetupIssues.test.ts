import { describe, it, expect } from 'vitest';
import {
  classifyUser,
  findUserSetupIssues,
  resolveUserDepartment,
  type ClassifyInput,
  type SetupIssueUserInput
} from '../../lib/userSetupIssues';

const departments = [
  { id: 'd-sales', name: 'Sales' },
  { id: 'd-hr', name: 'HR & Admin' },
  { id: 'd-ai', name: 'AI' }
];

function user(overrides: Partial<SetupIssueUserInput> = {}): SetupIssueUserInput {
  return {
    id: 'u1',
    name: 'Asha',
    username: 'asha',
    role: 'user',
    status: 'active',
    partnerId: null,
    isPartnerRole: false,
    departmentId: 'd-sales',
    departmentText: 'Sales',
    reportingManagerId: null,
    ...overrides
  };
}

function ctx(overrides: Partial<Omit<ClassifyInput, 'users'>> = {}): Omit<ClassifyInput, 'users'> {
  return {
    departments,
    managersByDepartment: { Sales: [{ id: 'm-sales' }], 'HR & Admin': [{ id: 'm-hr' }] },
    activeUserIds: new Set(['u1', 'm-sales', 'm-hr', 'rm']),
    ...overrides
  };
}

describe('resolveUserDepartment', () => {
  it('prefers the departmentId FK', () => {
    expect(resolveUserDepartment({ departmentId: 'd-hr', departmentText: 'Sales' }, departments)?.name).toBe('HR & Admin');
  });
  it('falls back to the legacy text, trimmed and case-insensitive', () => {
    expect(resolveUserDepartment({ departmentId: null, departmentText: '  sales ' }, departments)?.id).toBe('d-sales');
  });
  it('falls back to text when the FK points at no active department', () => {
    expect(resolveUserDepartment({ departmentId: 'gone', departmentText: 'AI' }, departments)?.id).toBe('d-ai');
  });
  it('returns null for empty or unmatched text', () => {
    expect(resolveUserDepartment({ departmentId: null, departmentText: '' }, departments)).toBeNull();
    expect(resolveUserDepartment({ departmentId: null, departmentText: 'Robotics' }, departments)).toBeNull();
  });
});

describe('classifyUser', () => {
  it('a user in a managed department has no issues', () => {
    expect(classifyUser(user(), ctx())).toEqual([]);
  });

  it('no department at all -> both issues (no department means no department manager)', () => {
    expect(classifyUser(user({ departmentId: null, departmentText: null }), ctx())).toEqual(['no_department', 'no_manager']);
  });

  it('unmatched department text -> no_department', () => {
    expect(classifyUser(user({ departmentId: null, departmentText: 'Robotics' }), ctx())).toContain('no_department');
  });

  it('no department but an active personal reporting manager -> only no_department', () => {
    expect(classifyUser(user({ departmentId: null, departmentText: null, reportingManagerId: 'rm' }), ctx())).toEqual(['no_department']);
  });

  it('department without a manager and no reporting manager -> no_manager', () => {
    expect(classifyUser(user({ departmentId: 'd-ai', departmentText: 'AI' }), ctx())).toEqual(['no_manager']);
  });

  it('department without a manager but an active reporting manager -> fine', () => {
    expect(classifyUser(user({ departmentId: 'd-ai', departmentText: 'AI', reportingManagerId: 'rm' }), ctx())).toEqual([]);
  });

  it('an inactive reporting manager falls back to the department managers (approversFor rule)', () => {
    const c = ctx({ activeUserIds: new Set(['u1', 'm-sales']) });
    expect(classifyUser(user({ reportingManagerId: 'rm' }), c)).toEqual([]);
    expect(classifyUser(user({ departmentId: 'd-ai', departmentText: 'AI', reportingManagerId: 'rm' }), c)).toEqual(['no_manager']);
  });

  it('an active reporting manager replaces the department managers', () => {
    // Reporting manager is the user themself -> resolves to self only, flagged,
    // even though the department has another manager (approversFor would not fall back).
    expect(classifyUser(user({ reportingManagerId: 'u1' }), ctx())).toEqual(['no_manager']);
  });

  it('the sole manager of their own department, with no reporting manager -> no_manager', () => {
    const c = ctx({ managersByDepartment: { Sales: [{ id: 'u1' }] } });
    expect(classifyUser(user(), c)).toEqual(['no_manager']);
  });

  it('one of several department managers is fine — someone else can approve', () => {
    const c = ctx({ managersByDepartment: { Sales: [{ id: 'u1' }, { id: 'm-sales' }] } });
    expect(classifyUser(user(), c)).toEqual([]);
  });
});

describe('findUserSetupIssues', () => {
  it('skips inactive and partner accounts and sorts by name', () => {
    const rows = findUserSetupIssues({
      ...ctx(),
      users: [
        user({ id: 'a', name: 'Zed', username: 'zed', departmentId: null, departmentText: null }),
        user({ id: 'b', name: 'Bea', username: 'bea', departmentId: 'd-ai', departmentText: 'AI' }),
        user({ id: 'c', name: 'Gone', status: 'inactive', departmentId: null, departmentText: null }),
        user({ id: 'd', name: 'Partner', partnerId: 'p1', departmentId: null, departmentText: null }),
        user({ id: 'e', name: 'PartnerRole', isPartnerRole: true, departmentId: null, departmentText: null }),
        user({ id: 'f', name: 'Fine' })
      ]
    });
    expect(rows.map((r) => r.id)).toEqual(['b', 'a']);
    expect(rows[0]).toEqual({ id: 'b', name: 'Bea', username: 'bea', role: 'user', department: 'AI', issues: ['no_manager'] });
    expect(rows[1].department).toBe('');
  });

  it('shows unmatched legacy text as the department and falls back to username for a blank name', () => {
    const rows = findUserSetupIssues({ ...ctx(), users: [user({ name: '', departmentId: null, departmentText: 'Robotics ' })] });
    expect(rows[0]).toMatchObject({ name: 'asha', department: 'Robotics', issues: ['no_department', 'no_manager'] });
  });
});
