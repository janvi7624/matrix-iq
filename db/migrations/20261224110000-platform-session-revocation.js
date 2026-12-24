'use strict';

// Platform sessions end after a critical security change
// (docs/enterprise-saas-audit.md §17; brief §11 "Implement session
// invalidation after critical security changes").
//
// platform_users.sessions_revoked_at — a Platform session (and a step-up
// confirmation) issued before this moment is refused. Set when the person's
// password, two-factor, role or status is changed by an owner.

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query('ALTER TABLE platform_users ADD COLUMN IF NOT EXISTS sessions_revoked_at timestamptz');
  },
  async down(queryInterface) {
    await queryInterface.sequelize.query('ALTER TABLE platform_users DROP COLUMN IF EXISTS sessions_revoked_at');
  }
};
