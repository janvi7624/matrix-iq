import { describe, it, expect, vi, beforeEach } from 'vitest';

// Items 1, 3 and 4.

vi.mock('../../lib/db', () => ({
  db: {
    Department: { findOne: vi.fn() },
    User: { findByPk: vi.fn() },
    AiRun: {}
  },
  isUuid: () => true
}));

import { db } from '../../lib/db';
import { departmentNameForInterests, resolveLeadDepartmentId } from '../../lib/ai/leadDepartment';
import { DOMAIN_DEPARTMENT } from '../../lib/domainDepartments';

const deptFindOne = db.Department.findOne as unknown as ReturnType<typeof vi.fn>;
const userFindByPk = db.User.findByPk as unknown as ReturnType<typeof vi.fn>;

/** Department ids keyed by name, as the real table would resolve them. */
const DEPT_ID: Record<string, string> = {
  Robotics: 'dept-robotics',
  AI: 'dept-ai',
  AV: 'dept-av',
  Sales: 'dept-sales'
};

beforeEach(() => {
  vi.clearAllMocks();
  deptFindOne.mockImplementation(async (opts: { where: { name: string } }) => {
    const id = DEPT_ID[opts.where.name];
    return id ? { get: () => id } : null;
  });
  userFindByPk.mockResolvedValue(null);
});

function userInDept(departmentId: string | null) {
  return { get: () => departmentId };
}

describe('departmentNameForInterests', () => {
  it('maps the three product domains that have departments', () => {
    expect(departmentNameForInterests(['robotics'])).toBe('Robotics');
    expect(departmentNameForInterests(['ai'])).toBe('AI');
    expect(departmentNameForInterests(['av'])).toBe('AV');
  });

  it('returns nothing for the domains that have no department', () => {
    // si/visitiq have no department of their own — the same gap
    // domainLeads.ts already documents for domain managers.
    expect(departmentNameForInterests(['si'])).toBe('');
    expect(departmentNameForInterests(['visitiq'])).toBe('');
    expect(departmentNameForInterests(['si', 'visitiq'])).toBe('');
  });

  it('takes the FIRST recognised interest when a lead has several', () => {
    // One lead gets one knowledge pack. Merging two departments' knowledge
    // would double the token budget and blur which department owns the
    // answer; first-match is at least stable and explainable.
    expect(departmentNameForInterests(['robotics', 'av'])).toBe('Robotics');
    expect(departmentNameForInterests(['av', 'robotics'])).toBe('AV');
  });

  it('skips unrecognised entries to reach a recognised one', () => {
    expect(departmentNameForInterests(['si', 'robotics'])).toBe('Robotics');
  });

  it('survives junk instead of throwing', () => {
    expect(departmentNameForInterests([])).toBe('');
    expect(departmentNameForInterests(null)).toBe('');
    expect(departmentNameForInterests('robotics')).toBe('');
    expect(departmentNameForInterests([null, 42, {}])).toBe('');
  });

  it('stays in step with the shared map', () => {
    // If a domain is added to DOMAIN_DEPARTMENT, this resolves it with no
    // change here — which is the point of the two files sharing one map.
    for (const [domain, name] of Object.entries(DOMAIN_DEPARTMENT)) {
      expect(departmentNameForInterests([domain])).toBe(name);
    }
  });
});

describe('resolveLeadDepartmentId — interest first, then ownership', () => {
  it('A META LEAD with no creator, assigned to Robotics, resolves to Robotics', async () => {
    // The case that could never be analysed before: metaLeadIngest lands a
    // lead with created_by AND assigned_to_id null rather than losing it, and
    // the old code read the department off the creator.
    const id = await resolveLeadDepartmentId({
      interests: ['robotics'],
      assigned_to_id: 'u-robotics-rep',
      created_by: null
    });
    expect(id).toBe('dept-robotics');
  });

  it('resolves an unowned Meta lead from its interests alone', async () => {
    const id = await resolveLeadDepartmentId({
      interests: ['robotics'],
      assigned_to_id: null,
      created_by: null
    });
    expect(id).toBe('dept-robotics');
    // No user lookup was needed at all.
    expect(userFindByPk).not.toHaveBeenCalled();
  });

  it('prefers the INTEREST over the owner, which is the whole decision', async () => {
    // A robotics enquiry captured by a Sales rep. Owner-first would resolve
    // to Sales: it would fail the Robotics pilot gate AND be analysed against
    // Sales' knowledge rather than the robotics specs that answer it. Most
    // leads are captured by Sales reps, so owner-first would get nearly every
    // lead wrong.
    userFindByPk.mockResolvedValue(userInDept('dept-sales'));
    const id = await resolveLeadDepartmentId({
      interests: ['robotics'],
      assigned_to_id: 'u-sales-rep',
      created_by: 'u-sales-rep'
    });
    expect(id).toBe('dept-robotics');
  });

  it('falls back to the ASSIGNEE when interests say nothing useful', async () => {
    userFindByPk.mockImplementation(async (id: string) =>
      id === 'u-assignee' ? userInDept('dept-av') : userInDept('dept-sales')
    );
    const id = await resolveLeadDepartmentId({
      interests: ['si'],
      assigned_to_id: 'u-assignee',
      created_by: 'u-creator'
    });
    // Assignment is the later, more deliberate act — a manager routing a
    // lead is expressing exactly the judgement this is recovering.
    expect(id).toBe('dept-av');
  });

  it('falls back to the CREATOR when there is no assignee', async () => {
    userFindByPk.mockImplementation(async (id: string) =>
      id === 'u-creator' ? userInDept('dept-ai') : null
    );
    const id = await resolveLeadDepartmentId({
      interests: [],
      assigned_to_id: null,
      created_by: 'u-creator'
    });
    expect(id).toBe('dept-ai');
  });

  it('skips an assignee who has no department', async () => {
    userFindByPk.mockImplementation(async (id: string) =>
      id === 'u-creator' ? userInDept('dept-ai') : userInDept(null)
    );
    const id = await resolveLeadDepartmentId({
      interests: [],
      assigned_to_id: 'u-no-dept',
      created_by: 'u-creator'
    });
    expect(id).toBe('dept-ai');
  });

  it('returns null when nothing can be derived', async () => {
    // Which the gate reads as "not enabled" — correct. A lead belonging to no
    // department has no department whose pilot opt-in could cover it, and no
    // knowledge base that is obviously the right one. Guessing would mean
    // analysing it against a department that never agreed.
    const id = await resolveLeadDepartmentId({
      interests: ['visitiq'],
      assigned_to_id: null,
      created_by: null
    });
    expect(id).toBeNull();
  });

  it('returns null when the interest names a department that does not exist', async () => {
    deptFindOne.mockResolvedValue(null);
    const id = await resolveLeadDepartmentId({
      interests: ['robotics'],
      assigned_to_id: null,
      created_by: null
    });
    expect(id).toBeNull();
  });
});
