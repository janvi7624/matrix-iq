import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// next/navigation is only needed by the hook itself, not by the pure
// module/clearing functions under test.
vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

import { clearModuleFilters, filterModuleOf, syncFilterModule } from '../../lib/persistentFilter';

class MemoryStorage {
  private data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  key(i: number) {
    return Array.from(this.data.keys())[i] ?? null;
  }
  getItem(k: string) {
    return this.data.has(k) ? this.data.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, String(v));
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
  clear() {
    this.data.clear();
  }
}

let ls: MemoryStorage;
beforeEach(() => {
  ls = new MemoryStorage();
  vi.stubGlobal('window', { localStorage: ls });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const save = (id: string, m: string, v: unknown) => ls.setItem(`mx-filter:${id}`, JSON.stringify({ m, v }));

describe('filterModuleOf', () => {
  it('uses the first path segment, so a record page shares its list module', () => {
    expect(filterModuleOf('/projects')).toBe('projects');
    expect(filterModuleOf('/projects/abc-123')).toBe('projects');
    expect(filterModuleOf('/')).toBe('/');
  });

  it('goes two segments deep under grouping prefixes', () => {
    expect(filterModuleOf('/admin/users')).toBe('admin/users');
    expect(filterModuleOf('/admin/users/42')).toBe('admin/users');
    expect(filterModuleOf('/tms/tasks/9')).toBe('tms/tasks');
    expect(filterModuleOf('/hr/employees')).toBe('hr/employees');
    expect(filterModuleOf('/tms')).toBe('tms');
  });
});

describe('syncFilterModule', () => {
  it('keeps filters while moving inside the same module', () => {
    syncFilterModule('/projects');
    save('projects.list.status', 'projects', ['won']);
    syncFilterModule('/projects/abc');
    syncFilterModule('/projects');
    expect(ls.getItem('mx-filter:projects.list.status')).not.toBeNull();
  });

  it('clears the previous module once another module opens', () => {
    syncFilterModule('/projects');
    save('projects.list.status', 'projects', ['won']);
    syncFilterModule('/leads');
    expect(ls.getItem('mx-filter:projects.list.status')).toBeNull();
    // ...and coming back starts clean rather than restoring it.
    syncFilterModule('/projects');
    expect(ls.getItem('mx-filter:projects.list.status')).toBeNull();
  });

  it('leaves non-filter storage alone', () => {
    ls.setItem('some-other-key', 'x');
    syncFilterModule('/projects');
    syncFilterModule('/leads');
    expect(ls.getItem('some-other-key')).toBe('x');
  });
});

describe('clearModuleFilters', () => {
  it('drops only the current module filters', () => {
    syncFilterModule('/projects');
    save('projects.list.search', 'projects', 'acme');
    save('leads.list.search', 'leads', 'stale');
    clearModuleFilters('/projects');
    expect(ls.getItem('mx-filter:projects.list.search')).toBeNull();
    expect(ls.getItem('mx-filter:leads.list.search')).not.toBeNull();
  });
});
