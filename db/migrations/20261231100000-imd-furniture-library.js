'use strict';
// Interior furniture library: Category → Family → Variant → Configurable options.
//
//   imd_categories      Wardrobe, Chairs, Kitchen, Beds…
//   imd_families        Sliding wardrobe, Dining chair, Base unit… (in a category)
//   imd_catalog_items   each row becomes a VARIANT: family_id, variant_label,
//                       reference_images, 2D CAD block + 3D model metadata,
//                       option_groups (handle, soft-close, lighting… with price deltas)
//   imd_room_items      options: the choice picked per option group
//
// Raw SQL with organization_id, like 20261230100000-interior-modular-design.js.
// Additive only; existing rows keep working (family_id NULL, no options).
// Backfill: one imd_categories row per distinct existing category text.
// down() removes exactly what up() added.

const NEW_TABLES = ['imd_families', 'imd_categories'];
const ITEM_COLUMNS = ['family_id', 'variant_label', 'reference_images', 'cad_block_path', 'cad_format', 'cad_block_name', 'model_format', 'option_groups'];

module.exports = {
  NEW_TABLES,
  ITEM_COLUMNS,
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q(`
        CREATE TABLE IF NOT EXISTS imd_categories (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          name varchar(120) NOT NULL CHECK (length(btrim(name)) > 0),
          icon varchar(40) NOT NULL DEFAULT '',
          sort_order integer NOT NULL DEFAULT 0,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz
        )`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS imd_categories_org_name_uq ON imd_categories (organization_id, lower(name)) WHERE deleted_at IS NULL`);
      await q(`
        CREATE TABLE IF NOT EXISTS imd_families (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          category_id uuid NOT NULL REFERENCES imd_categories (id) ON DELETE CASCADE,
          name varchar(160) NOT NULL CHECK (length(btrim(name)) > 0),
          description text NOT NULL DEFAULT '',
          image_url text NOT NULL DEFAULT '',
          sort_order integer NOT NULL DEFAULT 0,
          status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
          created_by uuid REFERENCES users (id) ON DELETE SET NULL,
          updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz
        )`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS imd_families_cat_name_uq ON imd_families (category_id, lower(name)) WHERE deleted_at IS NULL`);
      await q(`CREATE INDEX IF NOT EXISTS imd_families_org_idx ON imd_families (organization_id, category_id)`);

      await q(`ALTER TABLE imd_catalog_items
        ADD COLUMN IF NOT EXISTS family_id uuid REFERENCES imd_families (id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS variant_label varchar(120) NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS reference_images jsonb NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS cad_block_path text NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS cad_format varchar(4) NOT NULL DEFAULT '' CHECK (cad_format IN ('', 'dxf', 'dwg')),
        ADD COLUMN IF NOT EXISTS cad_block_name varchar(120) NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS model_format varchar(5) NOT NULL DEFAULT '' CHECK (model_format IN ('', 'glb', 'gltf', 'obj')),
        ADD COLUMN IF NOT EXISTS option_groups jsonb NOT NULL DEFAULT '[]'::jsonb`);
      await q(`CREATE INDEX IF NOT EXISTS imd_catalog_items_family_idx ON imd_catalog_items (family_id)`);
      await q(`ALTER TABLE imd_room_items ADD COLUMN IF NOT EXISTS options jsonb NOT NULL DEFAULT '{}'::jsonb`);

      // Backfill categories from the free-text category on existing items.
      await q(`
        INSERT INTO imd_categories (organization_id, name)
        SELECT DISTINCT organization_id, btrim(category) FROM imd_catalog_items
         WHERE deleted_at IS NULL AND btrim(category) <> ''
        ON CONFLICT DO NOTHING`);
    });
  },
  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q(`ALTER TABLE imd_room_items DROP COLUMN IF EXISTS options`);
      await q(`DROP INDEX IF EXISTS imd_catalog_items_family_idx`);
      for (const c of ITEM_COLUMNS) await q(`ALTER TABLE imd_catalog_items DROP COLUMN IF EXISTS ${c}`);
      for (const t of NEW_TABLES) await q(`DROP TABLE IF EXISTS ${t}`);
    });
  }
};
