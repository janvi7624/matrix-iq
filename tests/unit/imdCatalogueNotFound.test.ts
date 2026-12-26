import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Saving against another organization's catalogue record answers 404, exactly
// as it does for an id that does not exist. The real route and store run here;
// only the database is faked, and the fake applies the organization filter only
// when the SQL has it, so dropping `organization_id = :org` fails these tests.
const ORG_A = '00000000-0000-4000-8000-00000000000a';
const ORG_B = '00000000-0000-4000-8000-00000000000b';
const ITEM_A = '11111111-1111-4111-8111-111111111111';
const CAT_A = '22222222-2222-4222-8222-222222222222';
const FAM_A = '33333333-3333-4333-8333-333333333333';
const CAT_B = '44444444-4444-4444-8444-444444444444';
const FAM_B = '55555555-5555-4555-8555-555555555555';
const ITEM_B = '66666666-6666-4666-8666-666666666666';
const UNKNOWN = '99999999-9999-4999-8999-999999999999';

const h = vi.hoisted(() => ({ org: '', canManage: true, writes: [] as string[], logAudit: vi.fn(), savedFamily: undefined as unknown }));

const ROWS = [
  { table: 'imd_catalog_items', id: ITEM_A, org: ORG_A },
  { table: 'imd_categories', id: CAT_A, org: ORG_A },
  { table: 'imd_families', id: FAM_A, org: ORG_A },
  { table: 'imd_categories', id: CAT_B, org: ORG_B },
  { table: 'imd_families', id: FAM_B, org: ORG_B },
  { table: 'imd_catalog_items', id: ITEM_B, org: ORG_B }
];

vi.mock('@/lib/db', () => ({
  db: {},
  sequelize: {
    query: async (sql: string, { replacements: r }: { replacements: Record<string, unknown> }) => {
      const [, verb, table] = /^\s*(SELECT|UPDATE|INSERT INTO)[\s\S]*?(imd_\w+)/.exec(sql) || [];
      if (verb === 'INSERT INTO') {
        h.writes.push(table);
        h.savedFamily = r.family_id;
        return [{ id: 'new' }];
      }
      const scoped = /organization_id = :org/.test(sql);
      const id = /id = :categoryId AND/.test(sql) ? r.categoryId : /id = :familyId AND/.test(sql) ? r.familyId : r.id;
      const hits = ROWS.filter((x) => x.table === table && x.id === id && (!scoped || x.org === r.org));
      if (verb === 'UPDATE' && hits.length) {
        h.writes.push(table);
        h.savedFamily = r.family_id;
      }
      return hits.map((x) => ({ id: x.id }));
    }
  }
}));
vi.mock('@/lib/tenant/scoping', () => ({ sqlOrgId: async () => h.org }));
vi.mock('@/lib/viewerContext', () => ({ getViewerContext: async () => ({ userId: 'u1', username: 'QA_TEST_admin', role: 'admin' }) }));
vi.mock('@/lib/imd/access', () => ({ canManageImdCatalogue: () => h.canManage }));
vi.mock('@/lib/auditLogStore', () => ({ logAudit: h.logAudit }));

const save = async (body: unknown) => {
  const { POST } = await import('../../app/api/interior/catalogue/route');
  const res = await POST(new NextRequest('http://localhost/api/interior/catalogue', { method: 'POST', body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};
const item = (id: string) => ({ kind: 'item', id, data: { code: 'QA_TEST_1', name: 'QA_TEST item', item_type: 'cabinet', pricing_method: 'fixed', unit: 'nos', rate: 1, gst_percent: 18 } });
const family = (id: string | null, category_id: string) => ({ kind: 'family', id, data: { name: 'QA_TEST family', category_id } });

beforeEach(() => {
  h.org = ORG_B;
  h.canManage = true;
  h.writes.length = 0;
  h.savedFamily = undefined;
  h.logAudit.mockClear();
});

describe('interior catalogue: saving against another organization’s record', () => {
  it.each([
    ['item update', item(ITEM_A), item(UNKNOWN), 'Item not found.'],
    ['family update', family(FAM_A, CAT_B), family(UNKNOWN, CAT_B), 'Family not found.'],
    ['new family under its category', family(null, CAT_A), family(null, UNKNOWN), 'Category not found.']
  ])('%s: 404, identical to an unknown id, nothing written', async (_name, foreign, unknown, message) => {
    const a = await save(foreign);
    expect(a).toEqual({ status: 404, body: { error: message } });
    expect(await save(unknown)).toEqual(a);
    expect(h.writes).toEqual([]);
    expect(h.logAudit).not.toHaveBeenCalled();
  }, 30_000);

  it('the owning organization can still make the same three saves', async () => {
    h.org = ORG_A;
    expect((await save(item(ITEM_A))).status).toBe(200);
    expect((await save(family(FAM_A, CAT_A))).status).toBe(200);
    expect((await save(family(null, CAT_A))).status).toBe(200);
  });

  it('invalid input is still 400 and a role without access is still 403', async () => {
    expect((await save(family(null, ''))).status).toBe(400);
    h.canManage = false;
    expect((await save(item(ITEM_A))).status).toBe(403);
  });
});

describe('interior catalogue: an item’s family must belong to the item’s organization', () => {
  const withFamily = (id: string | null, family_id: unknown) => {
    const { data } = item(ITEM_B);
    return { kind: 'item', id, data: { ...data, family_id } };
  };

  describe.each([['create', null], ['update', ITEM_B]])('%s', (_op, id) => {
    it('foreign and nonexistent families: identical 404, nothing written', async () => {
      const foreign = await save(withFamily(id, FAM_A));
      expect(foreign).toEqual({ status: 404, body: { error: 'Family not found.' } });
      expect(await save(withFamily(id, UNKNOWN))).toEqual(foreign);
      expect(h.writes).toEqual([]);
      expect(h.logAudit).not.toHaveBeenCalled();
    });

    it('own family and no family are saved', async () => {
      expect((await save(withFamily(id, FAM_B))).status).toBe(200);
      expect(h.savedFamily).toBe(FAM_B);
      expect((await save(withFamily(id, null))).status).toBe(200);
      expect(h.savedFamily).toBeNull();
      expect(h.writes).toEqual(['imd_catalog_items', 'imd_catalog_items']);
    });

    it.each(['abc', 'null', FAM_B.slice(0, -1), ` ${FAM_B}`, 123, 0, false, {}, [FAM_B]])('malformed family %j: 400, nothing written', async (bad) => {
      expect(await save(withFamily(id, bad))).toEqual({ status: 400, body: { error: 'Pick a valid family.' } });
      expect(h.writes).toEqual([]);
      expect(h.logAudit).not.toHaveBeenCalled();
    });

    it.each([undefined, '', '  '])('blank family %j is saved as no family', async (blank) => {
      expect((await save(withFamily(id, blank))).status).toBe(200);
      expect(h.savedFamily).toBeNull();
    });
  });
});
