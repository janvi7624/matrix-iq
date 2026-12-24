'use strict';

// Organization-side infrastructure requests (docs/enterprise-saas-audit.md §15).
//
// infrastructure_change_requests — raised by an organization's Super Admin
//   from /settings/infrastructure; decided ONLY by the Platform (owner role).
//   `details` holds the non-secret part of what is asked for (host, port,
//   bucket, region …). A submitted password never lives here: it is sealed in
//   the vault (infrastructure_secrets) and only its reference is kept in
//   `secret_ref`. Rejecting or cancelling revokes that secret; approving hands
//   it to the organization's configuration. Control plane: stays in the
//   shared database.

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q(`CREATE TABLE IF NOT EXISTS infrastructure_change_requests (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      kind varchar(20) NOT NULL CHECK (kind IN ('database', 'database_password', 'storage', 'other')),
      status varchar(20) NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'rejected', 'cancelled')),
      details jsonb NOT NULL DEFAULT '{}'::jsonb,
      message text NOT NULL DEFAULT '',
      secret_ref varchar(80),
      submitted_by varchar(255) NOT NULL,
      decided_by varchar(255),
      decision_note text,
      decided_at timestamptz,
      last_test jsonb,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      CONSTRAINT infra_cr_secret_ref CHECK (secret_ref IS NULL OR secret_ref LIKE 'vault:%'),
      CONSTRAINT infra_cr_decided CHECK ((status IN ('approved', 'rejected')) = (decided_at IS NOT NULL))
    )`);
    // One open request of each kind per organization.
    await q(`CREATE UNIQUE INDEX IF NOT EXISTS infra_cr_one_open
      ON infrastructure_change_requests (organization_id, kind) WHERE status = 'submitted'`);
    await q('CREATE INDEX IF NOT EXISTS infra_cr_org_created ON infrastructure_change_requests (organization_id, created_at DESC)');
    await q(`CREATE INDEX IF NOT EXISTS infra_cr_open ON infrastructure_change_requests (created_at) WHERE status = 'submitted'`);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS infrastructure_change_requests');
  }
};
