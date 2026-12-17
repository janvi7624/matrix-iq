import { describe, it, expect, vi, beforeEach } from 'vitest';

// A lead is sales work: only the sales team may hold one. The assignment
// dropdown always narrowed the list, but nothing checked the id that came
// back, so any caller posting a different user id was obeyed. These cover the
// check that closed that, including the escape hatch for a deployment whose
// sales team is called something else.

const findByPk = vi.fn();
const count = vi.fn();
vi.mock('../../lib/db', () => ({
  db: {
    User: {
      findByPk: (...args: unknown[]) => findByPk(...args),
      count: (...args: unknown[]) => count(...args)
    }
  }
}));

import { assertLeadAssignee, isSalesPerson, LeadAssigneeError } from '../../lib/leadAssignee';

/** A users row as Sequelize hands it back. */
const row = (plain: Record<string, unknown>) => ({ get: (key: string) => plain[key] });

beforeEach(() => {
  findByPk.mockReset();
  count.mockReset();
  count.mockResolvedValue(5); // a sales team exists unless a test says otherwise
});

describe('isSalesPerson', () => {
  it('accepts both sales departments', () => {
    expect(isSalesPerson({ status: 'active', department: 'Sales' })).toBe(true);
    expect(isSalesPerson({ status: 'active', department: 'GEM - Sales' })).toBe(true);
  });

  it('rejects every other department', () => {
    for (const department of ['Accounts', 'Technical', 'HR', 'Back Office', 'Marketing', '']) {
      expect(isSalesPerson({ status: 'active', department })).toBe(false);
    }
  });

  it('rejects an inactive sales person', () => {
    expect(isSalesPerson({ status: 'inactive', department: 'Sales' })).toBe(false);
  });
});

describe('assertLeadAssignee', () => {
  it('allows a sales person', async () => {
    findByPk.mockResolvedValue(row({ id: 'u1', name: 'Rep', username: 'rep', status: 'active', department: 'Sales' }));
    await expect(assertLeadAssignee('u1')).resolves.toBeUndefined();
  });

  it('refuses someone from another department, naming them and the department', async () => {
    findByPk.mockResolvedValue(row({ id: 'u2', name: 'Pragnesh', username: 'pragnesh', status: 'active', department: 'Accounts' }));
    await expect(assertLeadAssignee('u2')).rejects.toThrow(LeadAssigneeError);
    await expect(assertLeadAssignee('u2')).rejects.toThrow(/sales team.*Pragnesh is in Accounts/);
  });

  it('refuses a deactivated sales person', async () => {
    findByPk.mockResolvedValue(row({ id: 'u3', name: 'Gone', username: 'gone', status: 'inactive', department: 'Sales' }));
    await expect(assertLeadAssignee('u3')).rejects.toThrow(/deactivated/);
  });

  it('refuses an id that no longer exists', async () => {
    findByPk.mockResolvedValue(null);
    await expect(assertLeadAssignee('missing')).rejects.toThrow(/no longer exists/);
  });

  it('refuses someone with no department set', async () => {
    findByPk.mockResolvedValue(row({ id: 'u4', name: 'Nobody', username: 'nobody', status: 'active', department: '' }));
    await expect(assertLeadAssignee('u4')).rejects.toThrow(/has no department set/);
  });

  // The escape hatch: an org that calls its sales team "Business Development"
  // has nobody matching, and a strict rule would make assignment impossible
  // for them. Where no sales department exists the rule stands down.
  it('stands down where the deployment has no sales department at all', async () => {
    count.mockResolvedValue(0);
    findByPk.mockResolvedValue(row({ id: 'u5', name: 'BD', username: 'bd', status: 'active', department: 'Business Development' }));
    await expect(assertLeadAssignee('u5')).resolves.toBeUndefined();
  });

  it('still refuses a deactivated account even with no sales department', async () => {
    count.mockResolvedValue(0);
    findByPk.mockResolvedValue(row({ id: 'u6', name: 'Gone', username: 'gone', status: 'inactive', department: 'Business Development' }));
    await expect(assertLeadAssignee('u6')).rejects.toThrow(/deactivated/);
  });

  // The cheap path must stay cheap: a sales person is approved on the single
  // findByPk, without the extra COUNT that only the refusal path needs.
  it('does not run the sales-team probe when the assignee is already sales', async () => {
    findByPk.mockResolvedValue(row({ id: 'u7', name: 'Rep', username: 'rep', status: 'active', department: 'Sales' }));
    await assertLeadAssignee('u7');
    expect(count).not.toHaveBeenCalled();
  });
});
