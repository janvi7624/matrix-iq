'use strict';

// How an organization's infrastructure is charged (docs/enterprise-saas-audit.md §16).
//
// organization_infrastructure_billing — one row per organization, set by the
//   Platform (billing roles). No row = 'included' (nothing charged), which is
//   what every organization had before this table existed.
//     mode 'included'       nothing charged; the invoice preview says so.
//     mode 'monthly_addon'  monthly_amount on the subscription invoice, as its
//                           own 'infrastructure' line.
//     mode 'usage'          monthly_amount (base, may be 0) + GB above the
//                           included allowance × rate, database and files
//                           apart, on the subscription invoice.
//     mode 'separate'       monthly_amount on its OWN invoice (kind
//                           'infrastructure'), never on the subscription one.
//   maintenance_monthly is an optional recurring maintenance charge (line kind
//   'maintenance'); it goes on whichever invoice carries the infrastructure.
//   Money only — no host, credential or secret is kept here. Control plane:
//   stays in the shared database.

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q(`CREATE TABLE IF NOT EXISTS organization_infrastructure_billing (
      organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
      mode varchar(20) NOT NULL DEFAULT 'included' CHECK (mode IN ('included', 'monthly_addon', 'usage', 'separate')),
      monthly_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (monthly_amount >= 0),
      included_db_gb numeric(12,2) NOT NULL DEFAULT 0 CHECK (included_db_gb >= 0),
      db_rate_per_gb numeric(12,2) NOT NULL DEFAULT 0 CHECK (db_rate_per_gb >= 0),
      included_file_gb numeric(12,2) NOT NULL DEFAULT 0 CHECK (included_file_gb >= 0),
      file_rate_per_gb numeric(12,2) NOT NULL DEFAULT 0 CHECK (file_rate_per_gb >= 0),
      maintenance_monthly numeric(12,2) NOT NULL DEFAULT 0 CHECK (maintenance_monthly >= 0),
      description varchar(200) NOT NULL DEFAULT '',
      version integer NOT NULL DEFAULT 1,
      updated_by varchar(255) NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT NOW()
    )`);
    // Separate infrastructure invoices are looked up per organization and month.
    await q(`CREATE INDEX IF NOT EXISTS platform_invoices_org_kind_period
      ON platform_invoices (organization_id, kind, period_start) WHERE status <> 'void'`);
  },

  async down(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q('DROP INDEX IF EXISTS platform_invoices_org_kind_period');
    await q('DROP TABLE IF EXISTS organization_infrastructure_billing');
  }
};
