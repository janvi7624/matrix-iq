'use strict';

// A Platform authenticator code can be used only once (docs/enterprise-saas-audit.md §19).
//
// platform_users.totp_last_step: the newest 30-second TOTP step this person
// has signed in or confirmed with. A code is accepted only if its step is
// later, claimed with one conditional UPDATE, so the same code (or an older
// one) can't be used twice, even by two requests racing each other.
// Cleared whenever the authenticator secret changes.

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query('ALTER TABLE platform_users ADD COLUMN IF NOT EXISTS totp_last_step bigint');
  },
  async down(queryInterface) {
    await queryInterface.sequelize.query('ALTER TABLE platform_users DROP COLUMN IF EXISTS totp_last_step');
  }
};
