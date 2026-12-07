'use strict';

// Platform panel, Phase 2 (docs/platform-multi-tenancy-design.md §4, §7).
//
// platform_users — OUR team (owner / admin / support / billing), completely
// separate from any organization's users table: their own login at
// /platform/login, their own session cookie, TOTP two-factor required.
// Global tables (no organization_id) — they sit above every organization.
//
// platform_audit_logs — append-only record of every platform action
// (organization created, suspended, plan changed, platform user added …).

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);

    await q(`CREATE TABLE IF NOT EXISTS platform_users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email varchar(255) NOT NULL,
      name varchar(255) NOT NULL DEFAULT '',
      platform_role varchar(20) NOT NULL DEFAULT 'admin',
      password_hash text NOT NULL,
      totp_secret varchar(64),
      totp_enabled boolean NOT NULL DEFAULT false,
      status varchar(20) NOT NULL DEFAULT 'active',
      last_login_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      CONSTRAINT platform_users_role_check CHECK (platform_role IN ('owner','admin','support','billing')),
      CONSTRAINT platform_users_status_check CHECK (status IN ('active','inactive'))
    )`);
    await q('CREATE UNIQUE INDEX IF NOT EXISTS platform_users_email_unique ON platform_users (lower(email))');

    await q(`CREATE TABLE IF NOT EXISTS platform_audit_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      at timestamptz NOT NULL DEFAULT NOW(),
      actor_id uuid REFERENCES platform_users(id) ON DELETE SET NULL,
      actor_email varchar(255) NOT NULL DEFAULT '',
      organization_id uuid REFERENCES organizations(id) ON DELETE SET NULL,
      action varchar(120) NOT NULL,
      details jsonb NOT NULL DEFAULT '{}'::jsonb,
      ip varchar(64) NOT NULL DEFAULT ''
    )`);
    await q('CREATE INDEX IF NOT EXISTS platform_audit_logs_at_idx ON platform_audit_logs (at DESC)');
    await q('CREATE INDEX IF NOT EXISTS platform_audit_logs_org_idx ON platform_audit_logs (organization_id, at DESC)');
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS platform_audit_logs');
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS platform_users');
  }
};
