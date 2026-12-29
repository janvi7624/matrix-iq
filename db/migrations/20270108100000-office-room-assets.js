'use strict';

// HR → Asset Management: assets that belong to the office, not to a person.
//
//   asset_rooms   the rooms of the office. Only a name.
//   room_assets   what stands in a room and how many: tables and chairs
//                 (Executive / Manager), ACs (Ceiling Cassette / Inverter or
//                 Normal), racks, lights, or anything else by name. One live
//                 row per item in a room: assigning more adds to its count.
//
// The item types and their kinds are listed in lib/assetRooms.ts; the CHECKs
// below repeat them.
//
// Every table carries organization_id; lib/assetRoomStore.ts filters and
// stamps it explicitly. Raw-SQL tables with no Sequelize model, like
// employee_assets.
//
// Additive only: two new tables, nothing existing is touched. down() drops
// exactly what up() created.
//
// Before running: print host, port and database name and STOP unless the
// database is the one you mean to change (see 20270104100000-chatbot-foundation.js).

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });

      await q(`
        CREATE TABLE IF NOT EXISTS asset_rooms (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          name varchar(80) NOT NULL CHECK (length(btrim(name)) > 0),
          created_by uuid REFERENCES users (id) ON DELETE SET NULL,
          updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz,
          UNIQUE (id, organization_id)
        )`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS asset_rooms_org_name_uq
                 ON asset_rooms (organization_id, lower(name)) WHERE deleted_at IS NULL`);

      await q(`
        CREATE TABLE IF NOT EXISTS room_assets (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          room_id uuid NOT NULL,
          item_type varchar(12) NOT NULL CHECK (item_type IN ('table','chair','ac','rack','light','other')),
          item_kind varchar(20) NOT NULL DEFAULT '',
          other_name varchar(120) NOT NULL DEFAULT '',
          quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 9999),
          created_by uuid REFERENCES users (id) ON DELETE SET NULL,
          updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz,
          FOREIGN KEY (room_id, organization_id) REFERENCES asset_rooms (id, organization_id),
          CHECK (CASE
                   WHEN item_type IN ('table','chair') THEN item_kind IN ('executive','manager')
                   WHEN item_type = 'ac' THEN item_kind IN ('ceiling_cassette','inverter_normal')
                   ELSE item_kind = ''
                 END),
          CHECK ((item_type = 'other') = (length(btrim(other_name)) > 0))
        )`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS room_assets_item_uq
                 ON room_assets (organization_id, room_id, item_type, item_kind, lower(other_name)) WHERE deleted_at IS NULL`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q('DROP TABLE IF EXISTS room_assets');
      await q('DROP TABLE IF EXISTS asset_rooms');
    });
  }
};
