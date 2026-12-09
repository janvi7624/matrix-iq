import { afterEach, describe, expect, it, vi } from 'vitest';
import { Op } from 'sequelize';
import { runAsOrg, runUnscoped, tenantScopingMode } from '../../lib/tenant/context';
import { isTenantTable, resolveScope, withOrgFilter } from '../../lib/tenant/scoping';

const ORG_A = '11111111-1111-4111-8111-111111111111';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('withOrgFilter', () => {
  it('adds the org as the whole where when there was none', () => {
    expect(withOrgFilter(undefined, ORG_A)).toEqual({ organization_id: ORG_A });
    expect(withOrgFilter({}, ORG_A)).toEqual({ organization_id: ORG_A });
  });

  it('ANDs with an existing where instead of replacing it', () => {
    const where = { status: 'active' };
    const out = withOrgFilter(where, ORG_A) as Record<symbol, unknown>;
    expect(out[Op.and]).toEqual([where, { organization_id: ORG_A }]);
  });

  it('keeps a symbol-only where (e.g. Op.or) intact', () => {
    const where = { [Op.or]: [{ a: 1 }, { b: 2 }] };
    const out = withOrgFilter(where, ORG_A) as Record<symbol, unknown>;
    expect(out[Op.and]).toEqual([where, { organization_id: ORG_A }]);
  });
});

const noRequest = async () => null;

describe('resolveScope', () => {
  it('returns the org inside runAsOrg', async () => {
    expect(await runAsOrg(ORG_A, () => resolveScope('Project', 'find', 'enforce', noRequest))).toBe(ORG_A);
  });

  it("falls back to the current request's organization", async () => {
    expect(await resolveScope('Project', 'find', 'enforce', async () => ORG_A)).toBe(ORG_A);
  });

  it('prefers an explicit job context over the request', async () => {
    const ORG_B = '22222222-2222-4222-8222-222222222222';
    expect(await runAsOrg(ORG_A, () => resolveScope('Project', 'find', 'enforce', async () => ORG_B))).toBe(ORG_A);
  });

  it('returns null inside runUnscoped, even in enforce mode', async () => {
    expect(await runUnscoped(() => resolveScope('Project', 'find', 'enforce', async () => ORG_A))).toBeNull();
  });

  it('fails closed in enforce mode when there is no context and no request', async () => {
    await expect(resolveScope('Project', 'find', 'enforce', noRequest)).rejects.toThrow(/Tenant scope missing/);
  });

  it('logs once and runs unfiltered in observe mode', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const call = () => resolveScope('Lead', 'count', 'observe', noRequest);
    expect(await call()).toBeNull();
    expect(await call()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('keeps contexts separate across concurrent work', async () => {
    const ORG_B = '22222222-2222-4222-8222-222222222222';
    const seen = await Promise.all([
      runAsOrg(ORG_A, async () => { await new Promise((r) => setTimeout(r, 5)); return resolveScope('X', 'find', 'enforce', noRequest); }),
      runAsOrg(ORG_B, async () => resolveScope('X', 'find', 'enforce', noRequest))
    ]);
    expect(seen).toEqual([ORG_A, ORG_B]);
  });
});

describe('mode and tables', () => {
  it('defaults to observe, so a server missing the setting still separates organizations', () => {
    vi.stubEnv('TENANT_SCOPING', '');
    expect(tenantScopingMode()).toBe('observe');
    vi.stubEnv('TENANT_SCOPING', 'nonsense');
    expect(tenantScopingMode()).toBe('observe');
    vi.stubEnv('TENANT_SCOPING', 'enforce');
    expect(tenantScopingMode()).toBe('enforce');
    // Off only when asked for by name.
    vi.stubEnv('TENANT_SCOPING', 'OFF');
    expect(tenantScopingMode()).toBe('off');
  });

  it('leaves global tables unscoped', () => {
    expect(isTenantTable('organizations')).toBe(false);
    expect(isTenantTable('festivals')).toBe(false);
    expect(isTenantTable('projects')).toBe(true);
  });
});
