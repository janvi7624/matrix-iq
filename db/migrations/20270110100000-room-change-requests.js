'use strict';

// HR → Asset Management → Office: changes to saved rooms and items that need
// approval. An office-asset handler who is not an admin or the HR manager can
// no longer rename a room, edit or delete an item, or delete a room that still
// has items — the change is filed here and applied only when an admin or the
// HR manager approves it (lib/roomChangeRequestStore.ts).
//
// Raw-SQL table with no Sequelize model, like asset_rooms / room_assets:
// organization_id is filtered and stamped explicitly.
//
// Additive only: one new table. down() drops exactly what up() created.
//
// Before running: print host, port and database name and STOP unless the
// database is the one you mean to change.

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q(`
        CREATE TABLE IF NOT EXISTS room_change_requests (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          kind varchar(16) NOT NULL CHECK (kind IN ('room_rename','room_delete','item_update','item_delete')),
          room_id uuid NOT NULL,
          item_id uuid,
          payload jsonb NOT NULL DEFAULT '{}'::jsonb,
          summary varchar(400) NOT NULL DEFAULT '',
          status varchar(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
          requested_by uuid REFERENCES users (id) ON DELETE SET NULL,
          decided_by uuid REFERENCES users (id) ON DELETE SET NULL,
          decided_at timestamptz,
          decision_remark varchar(500) NOT NULL DEFAULT '',
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          FOREIGN KEY (room_id, organization_id) REFERENCES asset_rooms (id, organization_id)
        )`);
      // One open request per room / item at a time.
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS room_change_requests_pending_uq
                 ON room_change_requests (organization_id, COALESCE(item_id, room_id)) WHERE status = 'pending'`);
      await q(`CREATE INDEX IF NOT EXISTS room_change_requests_org_status_idx
                 ON room_change_requests (organization_id, status, created_at DESC)`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS room_change_requests');
  }
};
