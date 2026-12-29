'use strict';

// Interior module: the CAD floor plan kept with a design.
//
//   - source: the DXF exactly as uploaded, gzipped. Never changed by editing.
//   - pieces: what the user did with it: every piece of furniture, its place,
//     its catalogue module and whether it counts (lib/imd/plan.ts).
//
// One drawing per design is current; an upload is not current until the
// design is saved with it. Additive only; down() drops the table.

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q(`
        CREATE TABLE IF NOT EXISTS imd_design_drawings (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          design_id uuid NOT NULL REFERENCES imd_designs (id) ON DELETE CASCADE,
          file_name varchar(200) NOT NULL,
          source bytea NOT NULL,
          unit varchar(2) NOT NULL DEFAULT 'mm' CHECK (unit IN ('mm','cm','m','in','ft')),
          pieces jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(pieces) = 'array'),
          room_names jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(room_names) = 'object'),
          is_current boolean NOT NULL DEFAULT false,
          created_by uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        )`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS imd_design_drawings_current_uq ON imd_design_drawings (design_id) WHERE is_current`);
      await q(`CREATE INDEX IF NOT EXISTS imd_design_drawings_design_idx ON imd_design_drawings (organization_id, design_id)`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS imd_design_drawings');
  }
};
