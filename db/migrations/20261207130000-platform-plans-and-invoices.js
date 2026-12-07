'use strict';

// Platform panel — Plans & pricing, and Billing (docs/platform-multi-tenancy-design.md §4, §7).
//
// platform_plans: plans become data the Platform edits (they were constants
// in lib/plans.ts, which now only seeds this table the first time it's read —
// lib/platform/plans.ts). Global.
//
// platform_invoices: what we bill each organization. Manual invoicing for now
// (issue → mark paid); a payment gateway can feed the same table later.

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);

    await q(`CREATE TABLE IF NOT EXISTS platform_plans (
      id varchar(40) PRIMARY KEY,
      name varchar(80) NOT NULL,
      tagline text NOT NULL DEFAULT '',
      price_monthly numeric(12,2),
      price_yearly numeric(12,2),
      currency varchar(3) NOT NULL DEFAULT 'INR',
      included_users integer,
      extra_user_price numeric(12,2),
      modules jsonb NOT NULL DEFAULT '[]'::jsonb,
      limits jsonb NOT NULL DEFAULT '{}'::jsonb,
      trial_days integer NOT NULL DEFAULT 14,
      is_public boolean NOT NULL DEFAULT true,
      is_active boolean NOT NULL DEFAULT true,
      sort integer NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT NOW()
    )`);

    await q(`CREATE TABLE IF NOT EXISTS platform_invoices (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      number varchar(40) NOT NULL UNIQUE,
      organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
      plan_id varchar(40),
      period_start date NOT NULL,
      period_end date NOT NULL,
      amount numeric(12,2) NOT NULL,
      gst_rate numeric(5,2) NOT NULL DEFAULT 18,
      gst_amount numeric(12,2) NOT NULL,
      total numeric(12,2) NOT NULL,
      status varchar(12) NOT NULL DEFAULT 'draft',
      due_date date,
      issued_at timestamptz,
      paid_at timestamptz,
      payment_ref varchar(120) NOT NULL DEFAULT '',
      notes text NOT NULL DEFAULT '',
      created_by varchar(255) NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      CONSTRAINT platform_invoices_status_check CHECK (status IN ('draft','issued','paid','void'))
    )`);
    await q('CREATE INDEX IF NOT EXISTS platform_invoices_org_idx ON platform_invoices (organization_id, period_start DESC)');
    await q('CREATE INDEX IF NOT EXISTS platform_invoices_status_idx ON platform_invoices (status)');
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS platform_invoices');
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS platform_plans');
  }
};
