'use strict';

// Which organization every user belongs to, kept in NANTA's database whatever
// database the organization's own data lives in. Sign-in and the per-request
// session check read it to know which database holds the user
// (lib/userDirectory.ts). Control plane: the infrastructure_ prefix keeps it
// in the shared database during a database move.
//
// infrastructure_user_directory   one row per user: id, organization,
//                                 username. Nothing else — the user's record
//                                 and password stay in the organization's
//                                 own database.
//
// Filled here from the users NANTA's database holds; users of an organization
// already on its own database are added the first time they are seen (and on
// every create / rename from now on).

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q(`CREATE TABLE IF NOT EXISTS infrastructure_user_directory (
      user_id uuid PRIMARY KEY,
      organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      username varchar(255) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW()
    )`);
    await q(`CREATE INDEX IF NOT EXISTS iud_org_username ON infrastructure_user_directory (organization_id, lower(username))`);
    await q(`INSERT INTO infrastructure_user_directory (user_id, organization_id, username)
             SELECT u.id, u.organization_id, u.username
               FROM users u
               JOIN organizations o ON o.id = u.organization_id
              WHERE u."deletedAt" IS NULL
             ON CONFLICT (user_id) DO NOTHING`);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS infrastructure_user_directory');
  }
};
