import { describe, it, expect } from 'vitest';
import { canAccessTmsProjectRow } from '../../lib/tmsProjectStore';
import type { TmsViewer } from '../../lib/tmsAccess';

// A project manager may borrow a teammate from another department, so being
// named on a project has to grant access by itself — at every tier. Before
// this, the manager tier was department-gated and never fell through to the
// membership check, so a borrowed team-lead could be added to a project and
// then be unable to open it.

const viewer = (over: Partial<TmsViewer>): TmsViewer =>
  ({
    userId: 'u1',
    username: 'u1',
    name: 'U One',
    role: 'engineer',
    isPrivileged: false,
    partnerId: '',
    department: 'AI',
    departmentId: 'dept-ai',
    ...over
  }) as TmsViewer;

const project = (over: Partial<Parameters<typeof canAccessTmsProjectRow>[1]> = {}) => ({
  department_id: 'dept-av',
  department_ids: [] as string[],
  project_manager_id: 'pm',
  team_member_ids: [] as string[],
  created_by: 'someone',
  ...over
});

describe('canAccessTmsProjectRow', () => {
  it('lets an engineer on the team in, whatever their department', () => {
    expect(canAccessTmsProjectRow(viewer({}), project({ team_member_ids: ['u1'] }))).toBe(true);
  });

  it('keeps an engineer who is not on the team out', () => {
    expect(canAccessTmsProjectRow(viewer({}), project())).toBe(false);
  });

  it('lets a borrowed team-lead from another department in', () => {
    const borrowed = viewer({ role: 'team-lead', departmentId: 'dept-ai' });
    expect(canAccessTmsProjectRow(borrowed, project({ team_member_ids: ['u1'] }))).toBe(true);
  });

  it('still keeps a manager out of another department\u2019s project they are not on', () => {
    expect(canAccessTmsProjectRow(viewer({ role: 'team-lead' }), project())).toBe(false);
  });

  it('keeps a manager in their own department\u2019s project', () => {
    expect(canAccessTmsProjectRow(viewer({ role: 'technical-manager' }), project({ department_id: 'dept-ai' }))).toBe(true);
  });

  it('lets the project manager in', () => {
    expect(canAccessTmsProjectRow(viewer({}), project({ project_manager_id: 'u1' }))).toBe(true);
  });

  it('lets the creator in, matched by username', () => {
    expect(canAccessTmsProjectRow(viewer({}), project({ created_by: 'u1' }))).toBe(true);
  });

  it('lets a privileged viewer in', () => {
    expect(canAccessTmsProjectRow(viewer({ isPrivileged: true }), project())).toBe(true);
  });
});
