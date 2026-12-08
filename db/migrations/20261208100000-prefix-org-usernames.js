'use strict';

// Everyone signs in at the same MatrixIQ address; outside NANTA the username
// says which organization a person belongs to: "<org short name>.<name>"
// (lib/tenant/orgUsername.ts). New users get the prefix from createUser; this
// renames the ones created before that rule (e.g. Allbotix's first admin
// "admin" -> "allbotix.admin"). NANTA's usernames are left exactly as they are.
//
// Idempotent: a username that already starts with its organization's prefix is
// skipped. Down is a no-op — a prefixed username can't be told apart from one
// that was typed that way.

const NANTA_ORG_ID = '00000000-0000-4000-8000-000000000001';

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(
      `UPDATE users u
          SET username = o.slug || '.' || u.username
         FROM organizations o
        WHERE u.organization_id = o.id
          AND o.id <> :nanta
          AND o.status <> 'deleted'
          AND lower(u.username) NOT LIKE lower(o.slug) || '.%'`,
      { replacements: { nanta: NANTA_ORG_ID } }
    );
  },

  async down() {}
};
