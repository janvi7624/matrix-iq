'use strict';

// Module-based subscriptions: a customer picks individual modules, users and
// storage instead of a fixed plan (lib/platform/modulePricing.ts).
//
// platform_module_prices: the monthly price and on/off state of each module.
// A module IS the sidebar module that Platform → Organization → Modules shows;
// its name, department, description and order stay in those records
// (module_config / platform_modules) and are never copied here. module_key has
// no foreign key because module_config keys are unique per organization only.
//
// platform_quote_requests (existing) becomes the subscription record: what was
// picked and the full price breakdown, kept as it was worked out on our
// server, so a later price change never alters it. At most one row per
// organization is 'active'. The rows already there keep their plan fields.
//
// User, storage and Administration rates live in platform_settings
// ('module_pricing'); the yearly discount and GST % stay where invoices
// already read them.
//
// Control plane: stays in the shared database.

const OLD_STATUSES = "'new','contacted','quoted','closed'";

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q(`CREATE TABLE IF NOT EXISTS platform_module_prices (
        module_key varchar(120) PRIMARY KEY,
        price_monthly numeric(12,2) NOT NULL CHECK (price_monthly >= 0),
        status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
        created_at timestamptz NOT NULL DEFAULT NOW(),
        updated_at timestamptz NOT NULL DEFAULT NOW(),
        updated_by varchar(255) NOT NULL DEFAULT ''
      )`);
      await q(`ALTER TABLE platform_quote_requests
        ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES organizations(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS source varchar(12) NOT NULL DEFAULT 'website',
        ADD COLUMN IF NOT EXISTS module_keys jsonb,
        ADD COLUMN IF NOT EXISTS users integer,
        ADD COLUMN IF NOT EXISTS storage_gb integer,
        ADD COLUMN IF NOT EXISTS billing_cycle varchar(10),
        ADD COLUMN IF NOT EXISTS pricing jsonb,
        ADD COLUMN IF NOT EXISTS monthly_subtotal numeric(16,2),
        ADD COLUMN IF NOT EXISTS discount_amount numeric(16,2),
        ADD COLUMN IF NOT EXISTS gst_amount numeric(16,2),
        ADD COLUMN IF NOT EXISTS total_amount numeric(16,2),
        ADD COLUMN IF NOT EXISTS activated_at timestamptz`);
      await q('ALTER TABLE platform_quote_requests DROP CONSTRAINT IF EXISTS platform_quote_requests_status_check');
      await q(`ALTER TABLE platform_quote_requests
        ADD CONSTRAINT platform_quote_requests_status_check CHECK (status IN (${OLD_STATUSES},'active','replaced')),
        ADD CONSTRAINT platform_quote_requests_source_check CHECK (source IN ('website','organization','platform')),
        ADD CONSTRAINT platform_quote_requests_cycle_check CHECK (billing_cycle IS NULL OR billing_cycle IN ('monthly','yearly')),
        ADD CONSTRAINT platform_quote_requests_amounts_check CHECK (
          COALESCE(users, 1) >= 1 AND COALESCE(storage_gb, 0) >= 0 AND COALESCE(monthly_subtotal, 0) >= 0
          AND COALESCE(discount_amount, 0) >= 0 AND COALESCE(gst_amount, 0) >= 0 AND COALESCE(total_amount, 0) >= 0
        )`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS platform_quote_requests_one_active_idx
        ON platform_quote_requests (organization_id) WHERE status = 'active'`);
      await q(`CREATE INDEX IF NOT EXISTS platform_quote_requests_org_idx
        ON platform_quote_requests (organization_id, created_at DESC) WHERE organization_id IS NOT NULL`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q('DROP INDEX IF EXISTS platform_quote_requests_org_idx');
      await q('DROP INDEX IF EXISTS platform_quote_requests_one_active_idx');
      await q("UPDATE platform_quote_requests SET status = 'closed' WHERE status IN ('active','replaced')");
      await q(`ALTER TABLE platform_quote_requests
        DROP CONSTRAINT IF EXISTS platform_quote_requests_status_check,
        DROP CONSTRAINT IF EXISTS platform_quote_requests_source_check,
        DROP CONSTRAINT IF EXISTS platform_quote_requests_cycle_check,
        DROP CONSTRAINT IF EXISTS platform_quote_requests_amounts_check`);
      await q(`ALTER TABLE platform_quote_requests
        DROP COLUMN IF EXISTS activated_at, DROP COLUMN IF EXISTS total_amount, DROP COLUMN IF EXISTS gst_amount,
        DROP COLUMN IF EXISTS discount_amount, DROP COLUMN IF EXISTS monthly_subtotal, DROP COLUMN IF EXISTS pricing,
        DROP COLUMN IF EXISTS billing_cycle, DROP COLUMN IF EXISTS storage_gb, DROP COLUMN IF EXISTS users,
        DROP COLUMN IF EXISTS module_keys, DROP COLUMN IF EXISTS source, DROP COLUMN IF EXISTS organization_id`);
      await q(`ALTER TABLE platform_quote_requests ADD CONSTRAINT platform_quote_requests_status_check CHECK (status IN (${OLD_STATUSES}))`);
      await q('DROP TABLE IF EXISTS platform_module_prices');
    });
  }
};
