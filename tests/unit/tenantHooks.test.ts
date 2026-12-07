import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataTypes, Op, Sequelize, type Model, type ModelStatic } from 'sequelize';
import { runAsOrg } from '../../lib/tenant/context';
import { installTenantScoping } from '../../lib/tenant/scoping';

// Real Sequelize models (never connected — hooks run without a database),
// so this checks what the scoping actually does to a query's options and to
// a new row, not just the helper functions.

vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => null }));

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';

let Project: ModelStatic<Model>;
let Festival: ModelStatic<Model>;

beforeEach(() => {
  vi.stubEnv('TENANT_SCOPING', 'enforce');
  const sequelize = new Sequelize('postgres://u:p@127.0.0.1:1/none', { logging: false });
  Project = sequelize.define('Project', { id: { type: DataTypes.UUID, primaryKey: true }, status: DataTypes.STRING }, { tableName: 'projects' });
  Festival = sequelize.define('Festival', { id: { type: DataTypes.UUID, primaryKey: true } }, { tableName: 'festivals' });
  installTenantScoping([Project, Festival]);
});

afterEach(() => vi.unstubAllEnvs());

type Hookable = { runHooks(name: string, ...args: unknown[]): Promise<void> };

describe('installed tenant hooks', () => {
  it('declares organization_id on tenant models only', () => {
    expect(Project.rawAttributes.organization_id).toBeDefined();
    expect(Festival.rawAttributes.organization_id).toBeUndefined();
  });

  it("filters a find by the running organization, keeping the caller's where", async () => {
    const options: { where?: unknown } = { where: { status: 'active' } };
    await runAsOrg(ORG_A, () => (Project as unknown as Hookable).runHooks('beforeFind', options));
    expect((options.where as Record<symbol, unknown>)[Op.and]).toEqual([{ status: 'active' }, { organization_id: ORG_A }]);
  });

  it('filters counts and bulk updates/destroys too', async () => {
    for (const hook of ['beforeCount', 'beforeBulkUpdate', 'beforeBulkDestroy']) {
      const options: { where?: unknown } = {};
      await runAsOrg(ORG_B, () => (Project as unknown as Hookable).runHooks(hook, options));
      expect(options.where).toEqual({ organization_id: ORG_B });
    }
  });

  it('stamps new rows with the organization', async () => {
    const row = Project.build({ id: '33333333-3333-4333-8333-333333333333', status: 'active' });
    await runAsOrg(ORG_A, () => (Project as unknown as Hookable).runHooks('beforeCreate', row, {}));
    expect(row.get('organization_id')).toBe(ORG_A);
  });

  it('refuses a tenant query with no organization in enforce mode', async () => {
    await expect((Project as unknown as Hookable).runHooks('beforeFind', {})).rejects.toThrow(/Tenant scope missing/);
  });

  it('never filters a global table', async () => {
    const options: { where?: unknown } = {};
    await (Festival as unknown as Hookable).runHooks('beforeFind', options);
    expect(options.where).toBeUndefined();
  });
});
