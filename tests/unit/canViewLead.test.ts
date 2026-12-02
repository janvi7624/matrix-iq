import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Op } from 'sequelize';

// Item 1. canViewLead must run the LEADS LIST's own filter against one id,
// not a parallel rule — so the assertions here are about the WHERE clause it
// hands the database, not just the boolean it returns.

vi.mock('../../lib/db', () => ({
  db: { Lead: { count: vi.fn() }, User: { findOne: vi.fn() } },
  isUuid: (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
}));
vi.mock('../../lib/departmentScope', () => ({
  resolveVisibilityScope: vi.fn(),
  canAccessOwnedRecord: vi.fn()
}));
vi.mock('../../lib/permissions', () => ({ isSalesLeadManager: vi.fn() }));
vi.mock('../../lib/recordStore', () => ({ createRecordStore: () => ({}) }));
vi.mock('../../lib/followUp', () => ({ isLeadUnattended: () => false }));

import { db } from '../../lib/db';
import { resolveVisibilityScope } from '../../lib/departmentScope';
import { isSalesLeadManager } from '../../lib/permissions';
import { canViewLead } from '../../lib/leadStore';

const LEAD_ID = '11111111-2222-3333-4444-555555555555';

const count = db.Lead.count as unknown as ReturnType<typeof vi.fn>;
const scope = resolveVisibilityScope as unknown as ReturnType<typeof vi.fn>;
const salesManager = isSalesLeadManager as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  count.mockResolvedValue(0);
  salesManager.mockResolvedValue(false);
});

/** The WHERE the store actually handed Sequelize. */
function lastWhere(): Record<string | symbol, unknown> {
  return count.mock.calls[0][0].where as Record<string | symbol, unknown>;
}

describe('canViewLead reuses the Leads list filter', () => {
  it("asks for the lead id AND the list's scope arms", async () => {
    // A manager whose scope covers a report: the report's user id is in
    // scopedUserIds, the manager's own id is too.
    scope.mockResolvedValue({ seesOrgWide: false, scopedUserIds: ['u-manager', 'u-report'] });
    count.mockResolvedValue(1);

    const allowed = await canViewLead('manoj', LEAD_ID);
    expect(allowed).toBe(true);

    const where = lastWhere();
    expect(where.id).toBe(LEAD_ID);

    // The scope arms are exactly the list's: created_by OR assigned_to_id,
    // both matched against scopedUserIds. If leadVisibilityWhere changes,
    // this changes with it — which is the point of reusing it.
    const or = where[Op.or] as Record<string, unknown>[];
    expect(or).toHaveLength(2);
    expect(or[0]).toEqual({ created_by: { [Op.in]: ['u-manager', 'u-report'] } });
    expect(or[1]).toEqual({ assigned_to_id: { [Op.in]: ['u-manager', 'u-report'] } });
  });

  it('lets a manager read a report’s lead', async () => {
    // The lead was captured by the report, not the manager. It matches the
    // created_by arm, so the row is found and the read is allowed.
    scope.mockResolvedValue({ seesOrgWide: false, scopedUserIds: ['u-manager', 'u-report'] });
    count.mockResolvedValue(1);

    expect(await canViewLead('manoj', LEAD_ID)).toBe(true);
  });

  it("refuses a lead outside the viewer's scope", async () => {
    scope.mockResolvedValue({ seesOrgWide: false, scopedUserIds: ['u-rep'] });
    // No row matches id + scope.
    count.mockResolvedValue(0);

    expect(await canViewLead('rahul', LEAD_ID)).toBe(false);
  });

  it('adds NO scope arms for an org-wide viewer, so the id alone decides', async () => {
    scope.mockResolvedValue({ seesOrgWide: true, scopedUserIds: null });
    count.mockResolvedValue(1);

    expect(await canViewLead('admin', LEAD_ID)).toBe(true);
    const where = lastWhere();
    expect(where.id).toBe(LEAD_ID);
    expect(where[Op.or]).toBeUndefined();
  });

  it('adds no scope arms for a Sales lead manager either', async () => {
    // seesAllLeads short-circuits the filter, same as in the list — including
    // the unowned Meta leads that match neither arm.
    scope.mockResolvedValue({ seesOrgWide: false, scopedUserIds: ['u-x'] });
    salesManager.mockResolvedValue(true);
    count.mockResolvedValue(1);

    expect(await canViewLead('manoj', LEAD_ID)).toBe(true);
    expect(lastWhere()[Op.or]).toBeUndefined();
  });

  it('refuses a non-UUID id WITHOUT querying', async () => {
    // A stale bookmark or an old Date.now()-style id makes Postgres throw
    // rather than match nothing — see isUuid in lib/db.ts.
    scope.mockResolvedValue({ seesOrgWide: true, scopedUserIds: null });

    expect(await canViewLead('admin', '1731830400000')).toBe(false);
    expect(await canViewLead('admin', '')).toBe(false);
    expect(count).not.toHaveBeenCalled();
  });

  it('does not consult usernames anywhere in the clause', async () => {
    // The trap this replaces: leads.created_by holds a USER ID, while
    // LeadRecord.created_by holds a USERNAME. A hand-written predicate is a
    // coin flip on which it gets; the query is not.
    scope.mockResolvedValue({ seesOrgWide: false, scopedUserIds: ['u-manager'] });
    count.mockResolvedValue(1);

    await canViewLead('manoj', LEAD_ID);
    expect(JSON.stringify(lastWhere())).not.toContain('manoj');
  });
});
