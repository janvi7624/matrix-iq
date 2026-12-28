import { beforeEach, describe, expect, it, vi } from 'vitest';

const rows = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock('../../lib/db', () => ({
  isUuid: (v: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v),
  db: {
    User: { findOne: vi.fn(async () => ({ get: () => 'actor' })) },
    AuditLog: { create: vi.fn(async (r: never) => void rows.push(r)), bulkCreate: vi.fn(async (r: never[]) => void rows.push(...r)) }
  }
}));
import { logAudit, logAuditMany, logAuditOrThrow } from '../../lib/auditLogStore';
import { db } from '../../lib/db';

// audit_logs.entity_id is UUID: a label there made Postgres reject the row,
// and the writers swallow errors, so the entry silently disappeared.
const ID = '11111111-1111-4111-8111-111111111111';
const entry = (entityId: string, remarks = 'a: 1 -> 2') => ({ by: 'x', role: 'admin' as never, entityType: 'department' as const, entityId, action: 'A', previousStatus: '', newStatus: '', remarks });
beforeEach(() => void (rows.length = 0));

describe('audit entity id', () => {
  it('a label goes to the remarks, never into the UUID column', async () => {
    await logAudit(entry('ai-settings'));
    await logAuditMany([entry(`ai-knowledge:${ID}`, '')]);
    expect(rows).toMatchObject([
      { entity_id: null, remarks: 'a: 1 -> 2 [ai-settings]', actor_id: 'actor' },
      { entity_id: null, remarks: `[ai-knowledge:${ID}]` }
    ]);
  });
  it('a real id is unchanged', async () => {
    await logAudit(entry(ID));
    await logAudit(entry(''));
    expect(rows).toMatchObject([{ entity_id: ID, remarks: 'a: 1 -> 2' }, { entity_id: null, remarks: 'a: 1 -> 2' }]);
  });
  it('logAudit never throws; logAuditOrThrow does', async () => {
    vi.mocked(db.AuditLog.create).mockRejectedValue(new Error('down'));
    await expect(logAudit(entry(ID))).resolves.toBeUndefined();
    await expect(logAuditOrThrow(entry(ID), {} as never)).rejects.toThrow('down');
  });
});
