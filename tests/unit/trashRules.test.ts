import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DataTypes } from 'sequelize';
import {
  NEVER_PURGEABLE_TABLES,
  RESTORE_ONLY_TYPES,
  ReferenceCount,
  TRASH_BULK_LIMIT,
  TRASH_MAX_DAYS,
  TRASH_MAX_PAGE_SIZE,
  TRASH_TYPES,
  TrashTypeConfig,
  canManageTrash,
  firstValue,
  getRestoreOnlyType,
  getTrashType,
  isConfirmed,
  parseOlderThanDays,
  parsePaging,
  planPurge,
  purgeCutoff,
  trashDisplayName
} from '../../lib/trashRules';

// Administration → Trash. Purging is irreversible, so the two things that
// decide what may be purged — the allow-list and the reference guard — are
// pinned here.

const MODELS_DIR = path.resolve(__dirname, '../../db/models');
const requireModel = createRequire(__filename);

// Reads each model file's define() call with a stub sequelize, so the test
// sees the real tableName / paranoid options without a database.
function loadModelOptions(): Map<string, { tableName?: string; paranoid?: boolean }> {
  const out = new Map<string, { tableName?: string; paranoid?: boolean }>();
  for (const file of readdirSync(MODELS_DIR)) {
    if (!file.endsWith('.js') || file === 'index.js') continue;
    const source = readFileSync(path.join(MODELS_DIR, file), 'utf8');
    const match = source.match(/sequelize\.define\(\s*'(\w+)'/);
    if (!match) continue;
    const factory = requireModel(path.join(MODELS_DIR, file));
    if (typeof factory !== 'function') continue;
    const stub = { define: (_name: string, _attrs: unknown, options: { tableName?: string; paranoid?: boolean }) => ({ options }) };
    try {
      const model = factory(stub, DataTypes) as { options: { tableName?: string; paranoid?: boolean } };
      out.set(match[1], model.options ?? {});
    } catch {
      // a model needing more than define() is irrelevant unless allow-listed — checked below
    }
  }
  return out;
}

const config = (over: Partial<TrashTypeConfig> = {}): TrashTypeConfig => ({
  key: 'thing',
  label: 'Things',
  model: 'Thing',
  table: 'things',
  displayName: (r) => String(r.name ?? ''),
  ownedChildren: ['thing_notes'],
  ...over
});
const ref = (over: Partial<ReferenceCount>): ReferenceCount => ({ table: 'other', column: 'thing_id', rule: 'a', live: 0, softDeleted: 0, ...over });

describe('canManageTrash', () => {
  it('is Admin and Super Admin only', () => {
    expect(canManageTrash('superadmin')).toBe(true);
    expect(canManageTrash('admin')).toBe(true);
    for (const role of ['manager', 'user', 'hr', 'accounts', 'backoffice', 'partner', '', null, undefined]) {
      expect(canManageTrash(role)).toBe(false);
    }
  });
});

describe('TRASH_TYPES allow-list', () => {
  const models = loadModelOptions();

  it('has unique keys and resolves each by key', () => {
    const keys = TRASH_TYPES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of TRASH_TYPES) expect(getTrashType(t.key)).toBe(t);
    expect(getTrashType('user')).toBeNull();
    expect(getTrashType('')).toBeNull();
    expect(getTrashType(undefined)).toBeNull();
  });

  it('only lists soft-delete (paranoid) models, with the table name the model really uses', () => {
    for (const t of TRASH_TYPES) {
      const options = models.get(t.model);
      expect(options, `model ${t.model} not found in db/models`).toBeDefined();
      expect(options?.paranoid, `${t.model} is not paranoid`).toBe(true);
      expect(options?.tableName, `${t.key} table`).toBe(t.table);
    }
  });

  it('never includes identity, audit, financial or compliance tables — as a type or as an owned child', () => {
    const banned = new Set(NEVER_PURGEABLE_TABLES);
    for (const t of TRASH_TYPES) {
      expect(banned.has(t.table), `${t.table} is allow-listed`).toBe(false);
      for (const child of t.ownedChildren) expect(banned.has(child), `${child} is cascaded by ${t.key}`).toBe(false);
      for (const child of t.detachable ?? []) expect(banned.has(child)).toBe(false);
    }
    const models = new Set(TRASH_TYPES.map((t) => t.model));
    for (const m of ['User', 'Department', 'Role', 'AuditLog', 'Reimbursement', 'ReimbursementSheet', 'PurchaseOrder', 'DailyReport', 'TmsBomRequest', 'TmsProcurement', 'Partner', 'PartnerDocument', 'SalesTarget']) {
      expect(models.has(m), `${m} must not be purgeable`).toBe(false);
    }
  });

  it('covers the user-facing record types', () => {
    const keys = new Set(TRASH_TYPES.map((t) => t.key));
    for (const k of ['project', 'lead', 'quotation', 'marketing_request', 'demo', 'delivery_challan', 'site_visit', 'material', 'general_task', 'custom_module_record', 'negotiation', 'installation', 'customer_response', 'product']) {
      expect(keys.has(k), k).toBe(true);
    }
  });

  it('never owns its own table (self-references are not children)', () => {
    for (const t of TRASH_TYPES) expect(t.ownedChildren).not.toContain(t.table);
  });

  it('cascades a project\'s own notes and timeline', () => {
    const project = getTrashType('project')!;
    expect(project.ownedChildren).toEqual(expect.arrayContaining(['project_notes', 'project_timeline_events']));
    // ...but never the deal records hanging off it.
    for (const t of ['leads', 'quotations', 'demo_schedule', 'purchase_orders', 'delivery_challans']) expect(project.ownedChildren).not.toContain(t);
  });
});

describe('RESTORE_ONLY_TYPES', () => {
  const models = loadModelOptions();
  const byTable = new Map([...models.values()].filter((o) => o.tableName).map((o) => [o.tableName as string, o]));

  it('has unique keys that never collide with a purgeable type', () => {
    const keys = RESTORE_ONLY_TYPES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of RESTORE_ONLY_TYPES) {
      expect(getRestoreOnlyType(t.key)).toBe(t);
      expect(getTrashType(t.key), `${t.key} must not be purgeable`).toBeNull();
      expect(TRASH_TYPES.some((p) => p.table === t.table), `${t.table} is in both lists`).toBe(false);
    }
  });

  it('lets the financial records be restored (never purged)', () => {
    const tables = new Set(RESTORE_ONLY_TYPES.map((t) => t.table));
    for (const t of ['reimbursements', 'reimbursement_sheets', 'office_operation_expenses', 'purchase_orders', 'po_register_entries', 'sales_targets', 'tms_bom_requests', 'tms_procurement']) {
      expect(tables.has(t), t).toBe(true);
    }
  });

  it('leaves out global tables that have no organization', () => {
    const tables = new Set(RESTORE_ONLY_TYPES.map((t) => t.table));
    for (const t of ['festivals', 'platform_announcements', 'platform_feature_flags', 'users', 'roles', 'departments']) expect(tables.has(t), t).toBe(false);
  });

  it('only lists model-backed tables whose model soft-deletes', () => {
    for (const t of RESTORE_ONLY_TYPES) {
      const options = byTable.get(t.table);
      if (options) expect(options.paranoid, `${t.table} model is not paranoid`).toBe(true);
    }
  });
});

describe('planPurge', () => {
  it('allows a record nothing points at', () => {
    expect(planPurge(config(), [])).toEqual({ ok: true, cascade: [], blockers: [] });
    expect(planPurge(config(), [ref({ live: 0, softDeleted: 0 })]).ok).toBe(true);
  });

  it('cascades owned children, live or deleted, whatever the FK rule', () => {
    const plan = planPurge(config(), [ref({ table: 'thing_notes', rule: 'a', live: 3, softDeleted: 2 })]);
    expect(plan.ok).toBe(true);
    expect(plan.cascade).toEqual([{ table: 'thing_notes', column: 'thing_id', rows: 5 }]);
  });

  it('refuses when a live record of another type still references it — even if the DB would null the link', () => {
    for (const rule of ['a', 'r', 'c', 'n', 'd'] as const) {
      const plan = planPurge(config(), [ref({ table: 'quotations', rule, live: 2 })]);
      expect(plan.ok, rule).toBe(false);
      expect(plan.blockers[0]).toMatch(/2 live records in quotations/);
    }
  });

  it('lets a declared detachable table keep living without the link, but only where the DB nulls it', () => {
    const c = config({ detachable: ['ai_runs'] });
    expect(planPurge(c, [ref({ table: 'ai_runs', rule: 'n', live: 4 })]).ok).toBe(true);
    expect(planPurge(c, [ref({ table: 'ai_runs', rule: 'a', live: 4 })]).ok).toBe(false);
  });

  it('refuses when deleted rows still reference it through a RESTRICT / NO ACTION / CASCADE key', () => {
    for (const rule of ['a', 'r', 'c'] as const) {
      const plan = planPurge(config(), [ref({ table: 'custom_module_records', rule, softDeleted: 1 })]);
      expect(plan.ok, rule).toBe(false);
      expect(plan.blockers[0]).toMatch(/1 deleted record in custom module records .*Purge those first/);
    }
  });

  it('allows deleted rows whose link the DB simply nulls', () => {
    expect(planPurge(config(), [ref({ rule: 'n', softDeleted: 5 })]).ok).toBe(true);
    expect(planPurge(config(), [ref({ rule: 'd', softDeleted: 5 })]).ok).toBe(true);
  });

  it('treats a self-reference (a revision chain) as a blocker, never as owned', () => {
    const c = config({ table: 'quotations', ownedChildren: ['quotations'] });
    expect(planPurge(c, [ref({ table: 'quotations', column: 'original_quotation_id', rule: 'n', live: 1 })]).ok).toBe(false);
  });

  it('reports every blocker, not just the first', () => {
    const plan = planPurge(config(), [
      ref({ table: 'thing_notes', live: 1 }),
      ref({ table: 'leads', rule: 'n', live: 1 }),
      ref({ table: 'deliveries', rule: 'r', softDeleted: 2 })
    ]);
    expect(plan.ok).toBe(false);
    expect(plan.blockers).toHaveLength(2);
    expect(plan.cascade).toHaveLength(1);
  });

  it('blocks a technical project that has BOM requests (financial, never owned) even when deleted', () => {
    const tms = getTrashType('tms_project')!;
    const plan = planPurge(tms, [
      ref({ table: 'tms_project_phases', rule: 'c', live: 2 }),
      ref({ table: 'tms_bom_requests', rule: 'c', softDeleted: 1 })
    ]);
    expect(plan.ok).toBe(false);
  });
});

describe('request parsing', () => {
  it('parsePaging clamps to sane bounds', () => {
    expect(parsePaging(undefined, undefined)).toEqual({ page: 1, pageSize: 25 });
    expect(parsePaging('3', '50')).toEqual({ page: 3, pageSize: 50 });
    expect(parsePaging('-1', '0')).toEqual({ page: 1, pageSize: 25 });
    expect(parsePaging('abc', '100000')).toEqual({ page: 1, pageSize: TRASH_MAX_PAGE_SIZE });
  });

  it('parseOlderThanDays accepts whole days only', () => {
    expect(parseOlderThanDays(0)).toBe(0);
    expect(parseOlderThanDays('30')).toBe(30);
    expect(parseOlderThanDays(TRASH_MAX_DAYS)).toBe(TRASH_MAX_DAYS);
    for (const bad of [-1, 1.5, 'x', '', null, undefined, true, TRASH_MAX_DAYS + 1]) expect(parseOlderThanDays(bad)).toBeNull();
  });

  it('purgeCutoff is N days before now', () => {
    const now = new Date('2026-12-04T12:00:00Z');
    expect(purgeCutoff(30, now).toISOString()).toBe('2026-11-04T12:00:00.000Z');
    expect(purgeCutoff(0, now).getTime()).toBe(now.getTime());
  });

  it('isConfirmed needs a literal confirm: true', () => {
    expect(isConfirmed({ confirm: true })).toBe(true);
    for (const body of [null, undefined, {}, { confirm: 'true' }, { confirm: 1 }, 'confirm']) expect(isConfirmed(body)).toBe(false);
  });

  it('bulk purge is bounded', () => {
    expect(TRASH_BULK_LIMIT).toBeGreaterThan(0);
    expect(TRASH_BULK_LIMIT).toBeLessThanOrEqual(500);
  });
});

describe('display names', () => {
  it('names a project by project name, then company, then client', () => {
    const p = getTrashType('project')!;
    expect(trashDisplayName(p, { project_name: 'HQ fit-out', company: 'Acme' })).toBe('HQ fit-out');
    expect(trashDisplayName(p, { company: 'Acme', client_name: 'Ravi' })).toBe('Acme');
  });

  it('falls back to a placeholder rather than an empty cell', () => {
    expect(trashDisplayName(getTrashType('project')!, {})).toBe('Untitled project');
  });

  it('firstValue picks the first non-empty scalar of a custom record', () => {
    expect(firstValue({ a: '', b: '  Widget ', c: 'x' })).toBe('Widget');
    expect(firstValue({ a: null, n: 42 })).toBe('42');
    expect(firstValue(null)).toBe('');
  });
});
