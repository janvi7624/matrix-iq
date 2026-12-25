import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ModuleConfigRecord } from '../../lib/types';

// Same arrangement as tests/unit/partnerModuleAccess.ts: moduleConfigStore
// reaches Sequelize through lib/db and its own memo cache, so mocking those
// two lets these tests exercise the GATE rather than query plumbing.
vi.mock('../../lib/db', () => ({ db: {}, isUuid: () => true }));
vi.mock('../../lib/memoCache', () => ({
  cached: vi.fn(async () => currentModules),
  invalidateCache: vi.fn()
}));
vi.mock('../../lib/hrExpenseAccess', () => ({
  canAccessHrExpenseModule: vi.fn(async () => false),
  isHrExpenseModule: vi.fn(() => false)
}));

import { isModuleAccessAllowed, listVisibleModules } from '../../lib/moduleConfigStore';

function mod(key: string, over: Partial<ModuleConfigRecord> = {}): ModuleConfigRecord {
  return {
    id: key,
    key,
    label: key,
    desc: '',
    icon: '',
    href: `/${key}`,
    section: 'TMS',
    order: 1,
    enabled: true,
    isCustom: false,
    visibleToRoles: [],
    ...over
  } as ModuleConfigRecord;
}

// The two tiles under test, with the exact visibility their seeds carry.
const SOLD = mod('my-sold-projects', {
  // ALL_ROLES_NO_HR — the sales-side roles, TMS role keys deliberately absent.
  visibleToRoles: ['superadmin', 'admin', 'manager', 'engineer', 'backoffice', 'user', 'marketing', 'accounts']
});
const COMPLETED = mod('tms-completed-projects', {
  visibleToRoles: ['superadmin', 'admin', 'technical-manager', 'team-lead', 'engineer', 'technician'],
  visibleToDepartments: ['AI', 'AV', 'R&D', 'Robotics']
});

// eslint-disable-next-line no-var
var currentModules: ModuleConfigRecord[] = [];

beforeEach(() => {
  currentModules = [SOLD, COMPLETED];
});

const keys = async (viewer: Parameters<typeof listVisibleModules>[0]) => (await listVisibleModules(viewer)).map((m) => m.key);

describe('My Sold Projects is sales-only, including the shared "engineer" role', () => {
  // The whole point of the department rule: 'engineer' sits in BOTH the
  // sales-side role list and TMS_ROLE_KEYS, so visibleToRoles alone cannot
  // separate a technical engineer from a sales engineer.
  for (const department of ['AI', 'AV', 'R&D', 'Robotics']) {
    it(`hides it from an engineer in ${department}`, async () => {
      const viewer = { role: 'engineer', isPrivileged: false, department };
      expect(await keys(viewer)).not.toContain('my-sold-projects');
      expect(await isModuleAccessAllowed('my-sold-projects', viewer)).toBe(false);
    });
  }

  it('keeps it for an engineer on the sales side', async () => {
    const viewer = { role: 'engineer', isPrivileged: false, department: 'Sales' };
    expect(await keys(viewer)).toContain('my-sold-projects');
    expect(await isModuleAccessAllowed('my-sold-projects', viewer)).toBe(true);
  });

  it('keeps it for a sales executive and for GEM - Sales', async () => {
    for (const department of ['Sales', 'GEM - Sales']) {
      const viewer = { role: 'user', isPrivileged: false, department };
      expect(await keys(viewer)).toContain('my-sold-projects');
      expect(await isModuleAccessAllowed('my-sold-projects', viewer)).toBe(true);
    }
  });

  it('keeps it for the non-selling office departments it was always open to', async () => {
    for (const [role, department] of [
      ['marketing', 'Marketing'],
      ['accounts', 'Accounts'],
      ['backoffice', 'Back Office']
    ] as const) {
      const viewer = { role, isPrivileged: false, department };
      expect(await keys(viewer)).toContain('my-sold-projects');
      expect(await isModuleAccessAllowed('my-sold-projects', viewer)).toBe(true);
    }
  });

  it('hides it from the TMS-only roles by role list alone, in any department', async () => {
    for (const role of ['technical-manager', 'team-lead', 'technician'] as const) {
      const viewer = { role, isPrivileged: false, department: 'Robotics' };
      expect(await keys(viewer)).not.toContain('my-sold-projects');
      expect(await isModuleAccessAllowed('my-sold-projects', viewer)).toBe(false);
    }
  });

  it('keeps it for an admin, and still withholds it from one filed in a technical department', async () => {
    const admin = { role: 'admin', isPrivileged: true, department: 'Administration' };
    expect(await isModuleAccessAllowed('my-sold-projects', admin)).toBe(true);
    // Deliberate: the rule is "this page is structurally empty for you", not a
    // permission narrowing, so it holds above the isPrivileged bypass too.
    const technicalAdmin = { role: 'admin', isPrivileged: true, department: 'AI' };
    expect(await isModuleAccessAllowed('my-sold-projects', technicalAdmin)).toBe(false);
  });
});

describe('Completed Projects is the technical counterpart', () => {
  it('shows for every TMS role inside a technical department', async () => {
    for (const role of ['technical-manager', 'team-lead', 'engineer', 'technician'] as const) {
      const viewer = { role, isPrivileged: false, department: 'Robotics' };
      expect(await keys(viewer)).toContain('tms-completed-projects');
      expect(await isModuleAccessAllowed('tms-completed-projects', viewer)).toBe(true);
    }
  });

  it('is withheld from a sales account', async () => {
    const viewer = { role: 'user', isPrivileged: false, department: 'Sales' };
    expect(await keys(viewer)).not.toContain('tms-completed-projects');
    expect(await isModuleAccessAllowed('tms-completed-projects', viewer)).toBe(false);
  });

  it('is withheld from a non-technical manager, who gets no isPrivileged bypass on a tms key', async () => {
    const viewer = { role: 'manager', isPrivileged: true, department: 'Sales' };
    expect(await isModuleAccessAllowed('tms-completed-projects', viewer)).toBe(false);
  });

  it('shows for Super Admin and Admin', async () => {
    for (const role of ['superadmin', 'admin'] as const) {
      const viewer = { role, isPrivileged: true, department: 'Administration' };
      expect(await isModuleAccessAllowed('tms-completed-projects', viewer)).toBe(true);
    }
  });

  it('the two tiles never both appear for the same person', async () => {
    const people = [
      { role: 'engineer', isPrivileged: false, department: 'AI' },
      { role: 'engineer', isPrivileged: false, department: 'Sales' },
      { role: 'technician', isPrivileged: false, department: 'AV' },
      { role: 'user', isPrivileged: false, department: 'Sales' },
      { role: 'manager', isPrivileged: true, department: 'Sales' }
    ];
    for (const viewer of people) {
      const shown = await keys(viewer);
      expect(shown.includes('my-sold-projects') && shown.includes('tms-completed-projects')).toBe(false);
    }
  });
});
