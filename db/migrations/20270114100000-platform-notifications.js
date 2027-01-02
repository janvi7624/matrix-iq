'use strict';

// Platform notifications (lib/platform/notifications.ts): what organizations
// and website visitors send to NANTA TECH, and services that end by
// themselves, shown under the bell in /platform and sent by email.
//
// platform_notifications: one row per event, shared by the whole Platform team.
// platform_notification_reads: who has read which.
// platform_notification_emails: extra addresses every notification is emailed
// to. An address only: no password, no role and no link to platform_users, so
// being on this list can never open the Platform.
//
// Control plane: stays in the shared database. Additive only.

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q(`CREATE TABLE IF NOT EXISTS platform_notifications (
        id bigserial PRIMARY KEY,
        kind varchar(40) NOT NULL,
        title varchar(300) NOT NULL,
        body text NOT NULL DEFAULT '',
        link varchar(300) NOT NULL DEFAULT '',
        organization_id uuid REFERENCES organizations(id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT NOW()
      )`);
      await q(`CREATE TABLE IF NOT EXISTS platform_notification_reads (
        notification_id bigint NOT NULL REFERENCES platform_notifications(id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
        read_at timestamptz NOT NULL DEFAULT NOW(),
        PRIMARY KEY (notification_id, user_id)
      )`);
      await q(`CREATE TABLE IF NOT EXISTS platform_notification_emails (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email varchar(255) NOT NULL UNIQUE CHECK (email = lower(email)),
        name varchar(120) NOT NULL DEFAULT '',
        created_by varchar(255) NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT NOW()
      )`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      for (const table of ['platform_notification_emails', 'platform_notification_reads', 'platform_notifications']) {
        await queryInterface.sequelize.query(`DROP TABLE IF EXISTS ${table}`, { transaction });
      }
    });
  }
};
