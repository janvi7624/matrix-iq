import { beforeEach, describe, expect, it, vi } from 'vitest';

// The menu rules run again every time the menu list is refreshed. They must
// settle: two rules once undid each other, so HR's Analytics tile came and went.

type Row = Record<string, unknown>;
const st = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], updates: [] as string[] }));
vi.mock('../../lib/db', () => ({
  isUuid: () => true,
  sequelize: {},
  db: {
    ModuleConfig: {
      count: async () => st.rows.length,
      destroy: async () => 0,
      bulkCreate: async (rows: Row[]) => void st.rows.push(...rows.map((r) => ({ ...r }))),
      findAll: async () =>
        st.rows.map((r) => ({
          get: (k?: unknown) => (typeof k === 'string' ? r[k] : { ...r }),
          update: async (attrs: Row) => (st.updates.push(`${r.key}: ${Object.keys(attrs)}`), Object.assign(r, attrs))
        }))
    }
  }
}));

import { getOrgScreenStates } from '../../lib/moduleConfigStore';

const refresh = () => getOrgScreenStates('00000000-0000-4000-8000-0000000000aa');
const roles = (key: string) => st.rows.find((r) => r.key === key)!.visibleToRoles as string[];

beforeEach(async () => {
  st.rows = [];
  await refresh(); // first run adds every built-in tile
  st.updates = [];
});

describe('menu rules', () => {
  it('leave every freshly added tile alone', async () => {
    await refresh();
    await refresh();
    expect(st.updates).toEqual([]);
  });

  it('keep Analytics away from HR, also when a flip had left it on', async () => {
    const row = st.rows.find((r) => r.key === 'analytics')!;
    row.visibleToRoles = [...roles('analytics'), 'hr'];
    for (let i = 0; i < 4; i++) {
      await refresh();
      expect(roles('analytics')).not.toContain('hr');
    }
    expect(st.updates).toEqual(['analytics: visibleToRoles']);
    expect(roles('analytics')).toEqual(expect.arrayContaining(['manager', 'accounts', 'marketing', 'user']));
  });
});
