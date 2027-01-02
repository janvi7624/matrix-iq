import { describe, it, expect, vi, beforeEach } from 'vitest';

// The demo list's approval_sync flag used to be worked out person by person
// (three queries each, one after another). It is now one batched lookup. This
// runs the OLD code, kept verbatim below, and the new code over the same
// invented organisations and requires the same answer for every demo.

type Row = Record<string, unknown>;
const store: { users: Row[]; managers: Record<string, { id: string; username: string; name: string }[]> } = { users: [], managers: {} };
const queries = { count: 0 };
const asRow = (u: Row) => ({ get: (k: string) => u[k] });
// Like the real model: a soft-deleted user is never returned.
const live = () => store.users.filter((u) => !u.deleted);

vi.mock('../../lib/db', () => ({
  db: {
    User: {
      findByPk: async (id: string) => {
        queries.count++;
        const u = live().find((x) => x.id === id);
        return u ? asRow(u) : null;
      },
      findAll: async (opts: { where: { id: Record<symbol, string[]> } }) => {
        queries.count++;
        const ids = opts.where.id[Object.getOwnPropertySymbols(opts.where.id)[0]];
        return live().filter((x) => ids.includes(x.id as string)).map(asRow);
      }
    }
  }
}));
vi.mock('../../lib/departmentStore', () => ({
  listDepartmentManagers: async () => {
    queries.count++;
    return store.managers;
  }
}));
vi.mock('../../lib/userStore', () => ({
  findUsersByIds: async (ids: string[]) => {
    queries.count++;
    return live().filter((u) => ids.includes(u.id as string));
  }
}));

import { Op } from 'sequelize';
import { db } from '../../lib/db';
import { findUsersByIds } from '../../lib/userStore';
import { listDepartmentManagers } from '../../lib/departmentStore';
import { approversFor } from '../../lib/reportingManagers';
import { annotateApprovalSync } from '../../lib/demoApprovalSync';

async function oldAnnotateApprovalSync<T extends { assigned_technical_person_id?: string }>(records: T[]): Promise<T[]> {
  const ids = Array.from(new Set(records.map((r) => r.assigned_technical_person_id).filter((v): v is string => !!v)));
  if (!ids.length) return records.map((r) => ({ ...r, approval_sync: false }));
  const people = await findUsersByIds(ids);
  const allManagers = await listDepartmentManagers();
  const byPerson = new Map<string, boolean>();
  for (const person of people) {
    const id = person.id;
    const department = person.department || '';
    if (!department) {
      byPerson.set(id, false);
      continue;
    }
    const approvers = await approversFor({ employeeId: id, departmentName: department, allManagers });
    if (!approvers.length) {
      byPerson.set(id, false);
      continue;
    }
    const settings = await db.User.findAll({
      where: { id: { [Op.in]: approvers.map((m) => m.id) } } as never,
      attributes: ['id', 'demo_approval_sync']
    });
    byPerson.set(id, settings.length === approvers.length && settings.every((s) => s.get('demo_approval_sync') === true));
  }
  return records.map((r) => ({
    ...r,
    approval_sync: r.assigned_technical_person_id ? byPerson.get(r.assigned_technical_person_id) === true : false
  }));
}

let seed = 1;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pick = <T,>(items: T[]): T => items[Math.floor(random() * items.length)];
const DEPARTMENTS = ['Technical', 'AV', 'Robotics', 'AI', 'NoManagers', ''];

function inventOrganisation() {
  const ids = Array.from({ length: 14 }, (_, i) => `u${i}`);
  store.users = ids.map((id) => ({
    id,
    username: `name-${id}`,
    name: `Name ${id}`,
    department: pick(DEPARTMENTS),
    status: random() < 0.2 ? 'inactive' : 'active',
    deleted: random() < 0.1,
    demo_approval_sync: pick([true, true, true, false, null]),
    reportingManagerId: random() < 0.5 ? '' : pick([...ids, 'no-such-user'])
  }));
  store.managers = {};
  for (const d of ['Technical', 'AV', 'Robotics', 'AI']) {
    // Now and then the same manager is listed twice.
    const list = Array.from({ length: Math.floor(random() * 4) }, () => pick(ids));
    if (list.length) store.managers[d] = list.map((id) => ({ id, username: `name-${id}`, name: `Name ${id}` }));
  }
  return Array.from({ length: 25 }, (_, i) => ({ id: `d${i}`, assigned_technical_person_id: pick([...ids, ...ids, '', 'no-such-user']) }));
}

beforeEach(() => {
  queries.count = 0;
});

describe('annotateApprovalSync: batched lookup against the old per-person one', () => {
  it('gives every demo the same answer over 500 invented organisations', async () => {
    let on = 0;
    let off = 0;
    for (let i = 0; i < 500; i++) {
      const demos = inventOrganisation();
      const before = await oldAnnotateApprovalSync(demos);
      const after = await annotateApprovalSync(demos);
      expect(after).toEqual(before);
      for (const d of after as { approval_sync?: boolean }[]) if (d.approval_sync) on++; else off++;
    }
    // Both answers must really occur, or the comparison proves nothing.
    expect(on).toBeGreaterThan(500);
    expect(off).toBeGreaterThan(500);
  });

  it('needs three queries however many people are assigned', async () => {
    let demos = inventOrganisation();
    while (new Set(demos.map((d) => d.assigned_technical_person_id)).size < 8) demos = inventOrganisation();
    queries.count = 0;
    await annotateApprovalSync(demos);
    expect(queries.count).toBeLessThanOrEqual(3);
  });
});
