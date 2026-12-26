'use strict';

// Subscription pricing (lib/platform/subscriptionPricing.ts).
//
// 1. Price locks FIRST. Every organization on a standard plan gets
//    profile.priceLock = the plan prices it is billed at today, so the new
//    list prices below never silently reprice an existing customer: they move
//    to new prices only on renewal (Platform → Organization → Plan & billing).
//    An organization that already has a lock keeps it. Add-ons it already
//    pays for keep their flat agreed price (no scaling key = flat).
//
// 2. New list prices for the four standard plans (only rows still holding
//    the earlier defaults' ids; a deployment that has not read the plans yet
//    seeds them from lib/plans.ts, which already carries these prices):
//      Starter ₹5,999 · 15 employees · ₹150 per extra employee
//      Growth  ₹9,999 · 50 employees · ₹100 per extra employee
//      Business ₹17,999 · 150 employees · ₹60 per extra employee
//      Enterprise: quoted
//    price_yearly = 12 months less the 10% annual discount.
//
// 3. platform_price_history: every change to a list price, the add-on
//    catalog or the billing rules, before and after (append-only).
//    platform_subscription_history: every change to an organization's
//    subscription (plan, add-ons, cycle, discount, renewal), with the prices
//    locked and the monthly subtotal at that moment.
//    platform_quotations: subscription quotations (enterprise and standard),
//    with the full breakdown the calculator produced.
//
// Control plane: all three tables stay in the shared database.

const NEW_PRICES = [
  { id: 'starter', pm: 5999, py: 64789.2, iu: 15, eu: 150 },
  { id: 'growth', pm: 9999, py: 107989.2, iu: 50, eu: 100 },
  { id: 'business', pm: 17999, py: 194389.2, iu: 150, eu: 60 }
];

const DEFAULT_TIERS = [
  { upTo: 50, multiplier: 1 },
  { upTo: 100, multiplier: 1.5 },
  { upTo: 150, multiplier: 2 },
  { upTo: 300, multiplier: 3 }
];

module.exports = {
  async up(queryInterface) {
    const q = (sql, replacements) => queryInterface.sequelize.query(sql, replacements ? { replacements } : undefined);

    await q(`CREATE TABLE IF NOT EXISTS platform_price_history (
      id bigserial PRIMARY KEY,
      entity varchar(40) NOT NULL,
      entity_id varchar(80) NOT NULL DEFAULT '',
      before jsonb,
      after jsonb,
      note text NOT NULL DEFAULT '',
      changed_by varchar(255) NOT NULL,
      changed_at timestamptz NOT NULL DEFAULT NOW()
    )`);
    await q('CREATE INDEX IF NOT EXISTS platform_price_history_entity_idx ON platform_price_history (entity, entity_id, changed_at DESC)');

    await q(`CREATE TABLE IF NOT EXISTS platform_subscription_history (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      change_type varchar(20) NOT NULL,
      from_plan varchar(40),
      to_plan varchar(40),
      cycle varchar(10) NOT NULL DEFAULT 'monthly',
      employees integer NOT NULL DEFAULT 0,
      price_lock jsonb,
      add_ons jsonb NOT NULL DEFAULT '[]'::jsonb,
      discount jsonb,
      monthly_subtotal numeric(12,2),
      note text NOT NULL DEFAULT '',
      created_by varchar(255) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      CONSTRAINT platform_subscription_history_type_check CHECK (change_type IN ('migrated','new','upgrade','downgrade','change','renewal')),
      CONSTRAINT platform_subscription_history_cycle_check CHECK (cycle IN ('monthly','yearly'))
    )`);
    await q('CREATE INDEX IF NOT EXISTS platform_subscription_history_org_idx ON platform_subscription_history (organization_id, created_at DESC)');

    await q(`CREATE TABLE IF NOT EXISTS platform_quotations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      number varchar(40) NOT NULL UNIQUE,
      organization_id uuid REFERENCES organizations(id) ON DELETE SET NULL,
      customer_name varchar(200) NOT NULL,
      customer_email varchar(255) NOT NULL DEFAULT '',
      customer_phone varchar(40) NOT NULL DEFAULT '',
      status varchar(12) NOT NULL DEFAULT 'draft',
      plan_id varchar(40) NOT NULL,
      cycle varchar(10) NOT NULL DEFAULT 'monthly',
      employees integer NOT NULL,
      input jsonb NOT NULL,
      breakdown jsonb NOT NULL,
      monthly_subtotal numeric(12,2) NOT NULL,
      discount_total numeric(12,2) NOT NULL DEFAULT 0,
      gst_rate numeric(5,2) NOT NULL DEFAULT 0,
      gst_amount numeric(12,2) NOT NULL DEFAULT 0,
      total numeric(12,2) NOT NULL,
      valid_until date,
      notes text NOT NULL DEFAULT '',
      created_by varchar(255) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      decided_by varchar(255),
      decided_at timestamptz,
      CONSTRAINT platform_quotations_status_check CHECK (status IN ('draft','sent','accepted','rejected','expired')),
      CONSTRAINT platform_quotations_cycle_check CHECK (cycle IN ('monthly','yearly')),
      CONSTRAINT platform_quotations_money_check CHECK (monthly_subtotal >= 0 AND discount_total >= 0 AND gst_amount >= 0 AND total >= 0)
    )`);
    await q('CREATE INDEX IF NOT EXISTS platform_quotations_status_idx ON platform_quotations (status, created_at DESC)');
    await q('CREATE INDEX IF NOT EXISTS platform_quotations_org_idx ON platform_quotations (organization_id)');

    // ---- 1. lock what each organization pays today, before any price moves ----
    const [plansTable] = await q("SELECT to_regclass('public.platform_plans') AS t");
    if (!plansTable[0] || !plansTable[0].t) return;
    const [orgs] = await q(`
      SELECT o.id, o.profile->>'plan' AS plan_id, p.price_monthly, p.included_users, p.extra_user_price,
             (SELECT COUNT(*)::int FROM users u WHERE u.organization_id = o.id AND u."deletedAt" IS NULL AND u.status <> 'inactive') AS employees
        FROM organizations o
        JOIN platform_plans p ON p.id = o.profile->>'plan'
       WHERE o.profile->'priceLock' IS NULL`);
    const now = new Date().toISOString();
    for (const o of orgs) {
      const lock = {
        planId: o.plan_id,
        priceMonthly: o.price_monthly === null ? null : Number(o.price_monthly),
        includedEmployees: o.included_users === null ? null : Number(o.included_users),
        extraEmployeePrice: o.extra_user_price === null ? null : Number(o.extra_user_price),
        tiers: DEFAULT_TIERS,
        annualDiscountPct: 10,
        lockedAt: now,
        lockedBy: 'migration 20261230100000'
      };
      await q(
        `UPDATE organizations SET profile = jsonb_set(COALESCE(profile, '{}'::jsonb), '{priceLock}', CAST(:lock AS jsonb), true) WHERE id = :id`,
        { id: o.id, lock: JSON.stringify(lock) }
      );
      await q(
        `INSERT INTO platform_subscription_history (organization_id, change_type, from_plan, to_plan, cycle, employees, price_lock, note, created_by)
         VALUES (:id, 'migrated', :plan, :plan, 'monthly', :employees, CAST(:lock AS jsonb), 'Prices locked at what the organization paid before the pricing update.', 'migration')`,
        { id: o.id, plan: o.plan_id, employees: Number(o.employees) || 0, lock: JSON.stringify(lock) }
      );
    }

    // ---- 2. the new list prices ----
    for (const p of NEW_PRICES) {
      const [before] = await q('SELECT id, price_monthly, price_yearly, included_users, extra_user_price FROM platform_plans WHERE id = :id', { id: p.id });
      if (!before.length) continue;
      await q(
        `UPDATE platform_plans SET price_monthly = :pm, price_yearly = :py, included_users = :iu, extra_user_price = :eu,
           limits = jsonb_set(COALESCE(limits, '{}'::jsonb), '{users}', to_jsonb(CAST(:iu AS int)), true), updated_at = NOW()
         WHERE id = :id`,
        p
      );
      await q(
        `INSERT INTO platform_price_history (entity, entity_id, before, after, note, changed_by)
         VALUES ('plan', :id, CAST(:before AS jsonb), CAST(:after AS jsonb), 'Pricing update: new list prices.', 'migration')`,
        {
          id: p.id,
          before: JSON.stringify(before[0]),
          after: JSON.stringify({ id: p.id, price_monthly: p.pm, price_yearly: p.py, included_users: p.iu, extra_user_price: p.eu })
        }
      );
    }
    await q(`UPDATE platform_plans SET price_monthly = NULL, price_yearly = NULL, included_users = NULL, extra_user_price = NULL, updated_at = NOW()
             WHERE id = 'enterprise' AND price_monthly IS NOT NULL`);
  },

  async down(queryInterface) {
    // The new tables go; locks and list prices stay — undoing them could
    // reprice customers, which is exactly what this migration avoids.
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q('DROP TABLE IF EXISTS platform_quotations');
    await q('DROP TABLE IF EXISTS platform_subscription_history');
    await q('DROP TABLE IF EXISTS platform_price_history');
  }
};
