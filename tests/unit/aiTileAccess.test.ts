import { describe, it, expect, vi } from 'vitest';
import type { ModuleConfigRecord } from '../../lib/types';

// Fix 1: a department manager who is not an admin must reach the Knowledge
// screen and nothing else.
//
// The cache is mocked so listModuleConfigs returns a fixed pair without
// touching the seeder or the database — the question here is the GATING, not
// how the rows are loaded.

const AI_KNOWLEDGE: ModuleConfigRecord = {
  id: 'm1',
  key: 'ai-knowledge',
  label: 'AI Knowledge',
  desc: '',
  icon: 'library',
  href: '/ai/knowledge',
  section: 'Administration',
  order: 95,
  enabled: true,
  isCustom: false,
  visibleToRoles: ['superadmin', 'admin']
};

const AI_SETTINGS: ModuleConfigRecord = {
  ...AI_KNOWLEDGE,
  id: 'm2',
  key: 'ai-sales-agent',
  label: 'AI Settings',
  href: '/admin/ai/settings',
  order: 94
};

vi.mock('../../lib/memoCache', () => ({
  // Ignores the loader: the rows are the fixture, so the seeder and the
  // database never run.
  cached: async () => [AI_SETTINGS, AI_KNOWLEDGE],
  invalidateCache: () => {}
}));
vi.mock('../../lib/db', () => ({ db: { ModuleConfig: { findAll: vi.fn() } }, isUuid: () => true }));
vi.mock('../../lib/feedbackWindow', () => ({ FEEDBACK_MODULE_KEY: 'feedback', isFeedbackWindowOpen: () => false }));

import { isModuleAccessAllowed, listVisibleModules } from '../../lib/moduleConfigStore';
import { aiTabsFor, AI_KNOWLEDGE_TAB } from '../../lib/ai/aiAdminTabs';

/** A department manager, on whatever role — the point is the flag. */
const DEPT_MANAGER = {
  role: 'user' as const,
  isPrivileged: false,
  isDepartmentManager: true,
  department: 'Robotics',
  username: 'manoj'
};

const PLAIN_SALES = { ...DEPT_MANAGER, isDepartmentManager: false };
const ADMIN = { role: 'admin' as const, isPrivileged: true, isDepartmentManager: false, department: null, username: 'admin' };

async function keysFor(viewer: Parameters<typeof listVisibleModules>[0]) {
  return (await listVisibleModules(viewer)).map((m) => m.key);
}

describe('fix 1 — the Knowledge tile reaches department managers', () => {
  it('a department manager who is NOT admin sees Knowledge and not Settings', async () => {
    const keys = await keysFor(DEPT_MANAGER);
    expect(keys).toContain('ai-knowledge');
    expect(keys).not.toContain('ai-sales-agent');
  });

  it('and may call the Knowledge module API, but not the admin one', async () => {
    expect(await isModuleAccessAllowed('ai-knowledge', DEPT_MANAGER)).toBe(true);
    expect(await isModuleAccessAllowed('ai-sales-agent', DEPT_MANAGER)).toBe(false);
  });

  it('works whatever role the manager holds', async () => {
    // Which is why this is gated on isDepartmentManager and not on a role
    // list: a department manager can be technical-manager, engineer, plain
    // 'user' or legacy 'manager', and no static visibleToRoles could name
    // them all. Note 'ai-knowledge' lists only the admin pair and is still
    // granted here — MANAGER_GATED_KEYS bypasses that list deliberately.
    for (const role of ['user', 'technical-manager', 'engineer', 'marketing'] as const) {
      const keys = await keysFor({ ...DEPT_MANAGER, role });
      expect(keys, `role ${role}`).toContain('ai-knowledge');
    }
  });

  // One sidebar entry: Knowledge is a tab inside AI Settings for an admin,
  // but the page itself stays reachable.
  it('an admin sees ONE AI tile, and can still open Knowledge', async () => {
    const keys = await keysFor(ADMIN);
    expect(keys).toContain('ai-sales-agent');
    expect(keys).not.toContain('ai-knowledge');
    expect(await isModuleAccessAllowed('ai-knowledge', ADMIN)).toBe(true);
  });

  it('a plain Sales user who manages nothing sees neither', async () => {
    const keys = await keysFor(PLAIN_SALES);
    expect(keys).not.toContain('ai-knowledge');
    expect(keys).not.toContain('ai-sales-agent');
    expect(await isModuleAccessAllowed('ai-knowledge', PLAIN_SALES)).toBe(false);
  });

  it('refuses a partner account outright', async () => {
    const partner = { role: 'partner-admin' as const, isPrivileged: false, partnerId: 'p1', department: null };
    const keys = await keysFor(partner);
    expect(keys).toEqual([]);
    expect(await isModuleAccessAllowed('ai-knowledge', partner)).toBe(false);
  });

  it('a disabled tile blocks everyone, admins included', async () => {
    // Module Manager's switch is the outermost gate.
    const off = { ...ADMIN };
    const original = AI_KNOWLEDGE.enabled;
    AI_KNOWLEDGE.enabled = false;
    try {
      expect(await isModuleAccessAllowed('ai-knowledge', off)).toBe(false);
    } finally {
      AI_KNOWLEDGE.enabled = original;
    }
  });
});

describe('fix 1 — the tab list follows the same rule', () => {
  it('offers a non-admin only Knowledge', () => {
    const tabs = aiTabsFor(false);
    expect(tabs).toEqual([AI_KNOWLEDGE_TAB]);
    expect(tabs.map((t) => t.label)).not.toContain('Settings');
    expect(tabs.map((t) => t.label)).not.toContain('Scoring Rules');
    expect(tabs.map((t) => t.label)).not.toContain('Run Log');
  });

  it('offers an AI admin all five', () => {
    const tabs = aiTabsFor(true);
    expect(tabs.map((t) => t.label)).toEqual(['Settings', 'Chatbot', 'Scoring Rules', 'Run Log', 'Knowledge']);
  });

  it('keeps Knowledge OUT of /admin, which is admin-only in proxy.ts', () => {
    // The contradiction this whole fix was about: the API grants department
    // managers access, and an /admin path would have refused them at the
    // door.
    expect(AI_KNOWLEDGE_TAB.href).toBe('/ai/knowledge');
    expect(AI_KNOWLEDGE_TAB.href.startsWith('/admin')).toBe(false);
    for (const tab of aiTabsFor(true).filter((t) => t.label !== 'Knowledge')) {
      expect(tab.href.startsWith('/admin/')).toBe(true);
    }
  });
});
