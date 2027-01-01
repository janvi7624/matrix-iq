import { describe, expect, it } from 'vitest';
import { suggestDepartments } from '../../lib/departmentSuggestions';

const dept = (name: string, managerIds: string[] = []) => ({ id: name.toLowerCase(), name, managerIds });

describe('suggestDepartments', () => {
  it('an interior company is offered Design and Site Execution, and told AV/Robotics are not needed', () => {
    const r = suggestDepartments({
      enabledModules: ['interior-design', 'quotation'],
      departments: ['Management', 'Sales', 'Accounts', 'HR', 'Administration', 'AV', 'Robotics'].map((n) => dept(n)),
      userCounts: new Map([['sales', 3]])
    });
    expect(r.suggest.map((s) => s.name)).toEqual(['Design', 'Site Execution']);
    expect(r.unused.map((u) => u.name)).toEqual(['AV', 'Robotics', 'Administration']);
    expect(r.unused.find((u) => u.name === 'AV')!.needed).toBe(false);
  });

  it('never offers to remove a department with people or a manager, or one approvals route through', () => {
    const r = suggestDepartments({
      enabledModules: [],
      departments: [dept('AV'), dept('Robotics', ['m1']), dept('HR'), dept('Accounts')],
      userCounts: new Map([['av', 1]])
    });
    expect(r.unused).toEqual([]);
  });

  it('missing core departments are suggested first', () => {
    const r = suggestDepartments({ enabledModules: ['support-tickets'], departments: [dept('Sales')], userCounts: new Map() });
    expect(r.suggest.map((s) => s.name)).toEqual(['Management', 'Accounts', 'HR', 'Administration', 'Customer Support']);
  });
});
