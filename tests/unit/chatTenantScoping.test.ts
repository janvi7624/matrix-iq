import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { inspect } from 'node:util';
import { DataTypes, Sequelize, type Model, type ModelStatic } from 'sequelize';

// The chat models get organization_id and the scoping hooks from
// installTenantScoping (lib/tenant/scoping.ts:90-133), because isTenantTable
// (:31-33) treats every table not in GLOBAL_TABLES as tenant-scoped. This runs
// the REAL installer over the REAL model definitions (no database connection:
// enforce mode throws in the hook, before any query is sent).

vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => null }));

/* eslint-disable @typescript-eslint/no-require-imports */
const defineConversation = require('../../db/models/chatConversation.js');
const defineMessage = require('../../db/models/chatMessage.js');
const defineFeedback = require('../../db/models/chatFeedback.js');
/* eslint-enable @typescript-eslint/no-require-imports */

const ORG = '11111111-1111-1111-1111-111111111111';
let models: ModelStatic<Model>[];
const prevMode = process.env.TENANT_SCOPING;

beforeAll(async () => {
  process.env.TENANT_SCOPING = 'enforce';
  const sequelize = new Sequelize('postgres://u:p@127.0.0.1:1/none', { logging: false });
  models = [defineConversation(sequelize, DataTypes), defineMessage(sequelize, DataTypes), defineFeedback(sequelize, DataTypes)];
  const { installTenantScoping } = await import('../../lib/tenant/scoping');
  expect(installTenantScoping(models)).toBe(3);
});

afterAll(() => {
  process.env.TENANT_SCOPING = prevMode;
});

describe('chat models are organization-scoped', () => {
  it('declares organization_id on every chat model', () => {
    for (const m of models) expect(m.rawAttributes.organization_id, m.name).toBeTruthy();
  });

  it('enforce mode: a query with no organization context throws before reaching the database', async () => {
    for (const m of models) await expect(m.findAll()).rejects.toThrow(/Tenant scope missing/);
  });

  it('inside runAsOrg: find is filtered by organization_id and create is stamped', async () => {
    const { runAsOrg } = await import('../../lib/tenant/context');
    const conv = models[0];
    const options: { where?: unknown } = { where: { user_id: 'u' } };
    await runAsOrg(ORG, () => conv.runHooks('beforeFind', options));
    // withOrgFilter wraps in Op.and (a Symbol key), so inspect rather than JSON.stringify.
    expect(inspect(options.where, { depth: 5 })).toContain(ORG);

    const instance = conv.build({ mode: 'user', user_id: 'u', expires_at: new Date() });
    await runAsOrg(ORG, () => conv.runHooks('beforeCreate', instance));
    expect(instance.get('organization_id')).toBe(ORG);
  });
});
