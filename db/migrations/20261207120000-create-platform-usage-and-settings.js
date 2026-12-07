'use strict';

// Platform usage & cost tracking (docs/platform-multi-tenancy-design.md §4,
// "organization_usage"; lib/platform/costs.ts).
//
// organization_usage_daily — per organization, per day, per metric counters
// (today: 'emails_sent', incremented by lib/email/emailService.ts after every
// successful send). Global-style table keyed by organization: it is written
// with the org explicitly, never through the tenant hooks, and is not in
// TENANT_TABLES.
//
// platform_settings — global key/value settings for the platform panel
// (today: 'cost_rates', edited at /platform/costs).

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);

    await q(`CREATE TABLE IF NOT EXISTS organization_usage_daily (
      organization_id uuid NOT NULL REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE CASCADE,
      day date NOT NULL,
      metric varchar(40) NOT NULL,
      value bigint NOT NULL DEFAULT 0,
      PRIMARY KEY (organization_id, day, metric)
    )`);
    await q('CREATE INDEX IF NOT EXISTS organization_usage_daily_metric_day_idx ON organization_usage_daily (metric, day)');

    await q(`CREATE TABLE IF NOT EXISTS platform_settings (
      key varchar(80) PRIMARY KEY,
      value jsonb NOT NULL DEFAULT '{}'::jsonb,
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      updated_by varchar(255)
    )`);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS platform_settings');
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS organization_usage_daily');
  }
};
