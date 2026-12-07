import { describe, expect, it } from 'vitest';

// The per-org unique-key migration rebuilds each index from its real
// definition. These check the text surgery on definitions shaped exactly like
// the ones Postgres returns from pg_indexes.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const m = require('../../db/migrations/20261205120000-per-org-unique-keys.js') as {
  TARGETS: { table: string; columns: string[] }[];
  keyList(def: string): string | null;
  withOrgFirst(def: string): string;
  withoutOrg(def: string): string;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const tenancy = require('../../db/migrations/20261205100000-create-organizations-and-tenant-columns.js') as { TENANT_TABLES: string[] };

describe('per-org unique keys migration', () => {
  it('puts organization_id first and keeps the rest', () => {
    const def = 'CREATE UNIQUE INDEX users_username_unique ON public.users USING btree (username)';
    expect(m.withOrgFirst(def)).toBe('CREATE UNIQUE INDEX users_username_unique ON public.users USING btree (organization_id, username)');
  });

  it('keeps a partial WHERE and an expression key intact', () => {
    const partial = 'CREATE UNIQUE INDEX partners_partner_code_unique ON public.partners USING btree (partner_code) WHERE (deleted_at IS NULL)';
    expect(m.withOrgFirst(partial)).toBe('CREATE UNIQUE INDEX partners_partner_code_unique ON public.partners USING btree (organization_id, partner_code) WHERE (deleted_at IS NULL)');
    const expr = "CREATE UNIQUE INDEX lead_score_rules_key_dept_uq ON public.lead_score_rules USING btree (key, COALESCE(department_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE (deleted_at IS NULL)";
    expect(m.keyList(m.withOrgFirst(expr))).toBe("organization_id, key, COALESCE(department_id, '00000000-0000-0000-0000-000000000000'::uuid)");
  });

  it('round-trips through down()', () => {
    const def = 'CREATE UNIQUE INDEX x ON public.monthly_summary_runs USING btree (job_key, scope_key, month_key)';
    expect(m.withoutOrg(m.withOrgFirst(def))).toBe(def);
  });

  it('only targets tenant tables', () => {
    for (const t of m.TARGETS) expect(tenancy.TENANT_TABLES).toContain(t.table);
  });
});
