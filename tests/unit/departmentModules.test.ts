import { describe, expect, it } from 'vitest';
import { departmentAllowsModule, nextDepartmentList } from '../../lib/moduleConfigStore';
import type { ModuleConfigRecord } from '../../lib/types';

describe('nextDepartmentList (Department Master → Features)', () => {
  const others = ['Sales', 'HR'];

  it('leaves a module alone when nothing changes', () => {
    expect(nextDepartmentList([], 'Tech', true, others)).toBeNull();
    expect(nextDepartmentList(['Tech'], 'Tech', true, others)).toBeNull();
    expect(nextDepartmentList(['Sales'], 'Tech', false, others)).toBeNull();
  });

  it('adds the department to a module limited to others', () => {
    expect(nextDepartmentList(['Sales'], 'Tech', true, others)).toEqual(['Sales', 'Tech']);
  });

  it('hides an open module by listing every other department', () => {
    expect(nextDepartmentList([], 'Tech', false, others)).toEqual(['Sales', 'HR']);
  });

  it('removes the department from a list', () => {
    expect(nextDepartmentList(['Sales', 'Tech'], 'Tech', false, others)).toEqual(['Sales']);
  });

  it('never empties a list, since empty means every department', () => {
    expect(nextDepartmentList(['Tech'], 'Tech', false, others)).toBe('only-this');
    expect(nextDepartmentList([], 'Tech', false, [])).toBe('only-this');
  });
});

describe('departmentAllowsModule', () => {
  const mod = (visibleToDepartments: string[]) => ({ visibleToDepartments }) as unknown as ModuleConfigRecord;

  it('lets admins see everything', () => {
    expect(departmentAllowsModule(mod(['Sales']), 'Tech', true)).toBe(true);
  });

  it('limits employees to the listed departments', () => {
    expect(departmentAllowsModule(mod(['Sales']), 'Tech', false)).toBe(false);
    expect(departmentAllowsModule(mod(['Sales']), 'Sales', false)).toBe(true);
    expect(departmentAllowsModule(mod([]), 'Tech', false)).toBe(true);
  });
});
