'use strict';

// Interior & Modular Design — Phase 1 (Modular Quote).
//
// Catalogue (items, materials/finishes/edge bands, allowed options, price
// lists) and the design workspace on a Sales project (designs → rooms → items,
// frozen versions with their BOQ, client share links). Pricing lives in
// lib/imd/pricing.ts; the quotation itself is a normal `quotations` row
// (proposal_kind 'modular'), linked from imd_design_versions.quotation_id.
//
// Raw-SQL tables, like project_close_requests: lib/imd/*Store.ts filters and
// stamps organization_id from the signed-in session on every statement.
// Sizes in mm; board/laminate rates per sq ft, edge band per running metre;
// GST per item/material.
//
// Additive only. down() drops exactly what up() created.

const TABLES = [
  'imd_share_links',
  'imd_design_versions',
  'imd_room_items',
  'imd_rooms',
  'imd_designs',
  'imd_price_list_rates',
  'imd_price_lists',
  'imd_item_options',
  'imd_materials',
  'imd_catalog_items'
];

module.exports = {
  TABLES,
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });

      await q(`
        CREATE TABLE IF NOT EXISTS imd_catalog_items (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          code varchar(60) NOT NULL,
          name varchar(200) NOT NULL CHECK (length(btrim(name)) > 0),
          item_type varchar(20) NOT NULL DEFAULT 'cabinet'
            CHECK (item_type IN ('cabinet','wardrobe','panel','hardware','material','appliance','accessory','service','other')),
          category varchar(120) NOT NULL DEFAULT '',
          department_id uuid REFERENCES departments (id) ON DELETE SET NULL,
          product_id uuid REFERENCES products (id) ON DELETE SET NULL,
          pricing_method varchar(10) NOT NULL DEFAULT 'fixed' CHECK (pricing_method IN ('panel','raw','fixed')),
          unit varchar(20) NOT NULL DEFAULT 'nos',
          rate numeric(14,2) NOT NULL DEFAULT 0 CHECK (rate >= 0),
          gst_percent numeric(5,2) NOT NULL DEFAULT 18 CHECK (gst_percent >= 0 AND gst_percent <= 100),
          brand varchar(120) NOT NULL DEFAULT '',
          image_url text NOT NULL DEFAULT '',
          model_url text NOT NULL DEFAULT '',
          width_mm integer, height_mm integer, depth_mm integer,
          min_width_mm integer, max_width_mm integer,
          min_height_mm integer, max_height_mm integer,
          min_depth_mm integer, max_depth_mm integer,
          construction jsonb NOT NULL DEFAULT '{}'::jsonb,
          raw_materials jsonb NOT NULL DEFAULT '[]'::jsonb,
          hardware jsonb NOT NULL DEFAULT '[]'::jsonb,
          labour_basis varchar(10) NOT NULL DEFAULT 'none' CHECK (labour_basis IN ('none','per_unit','per_sqft','percent')),
          labour_rate numeric(14,2) NOT NULL DEFAULT 0 CHECK (labour_rate >= 0),
          description text NOT NULL DEFAULT '',
          status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
          created_by uuid REFERENCES users (id) ON DELETE SET NULL,
          updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz
        )`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS imd_catalog_items_org_code_uq ON imd_catalog_items (organization_id, lower(code)) WHERE deleted_at IS NULL`);
      await q(`CREATE INDEX IF NOT EXISTS imd_catalog_items_org_type_idx ON imd_catalog_items (organization_id, item_type)`);

      await q(`
        CREATE TABLE IF NOT EXISTS imd_materials (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          code varchar(60) NOT NULL,
          name varchar(200) NOT NULL CHECK (length(btrim(name)) > 0),
          kind varchar(20) NOT NULL CHECK (kind IN ('board','laminate','finish','edge_band','glass','other')),
          thickness_mm numeric(6,2),
          rate numeric(14,2) NOT NULL DEFAULT 0 CHECK (rate >= 0),
          rate_unit varchar(10) NOT NULL DEFAULT 'sqft' CHECK (rate_unit IN ('sqft','rmt','unit','sheet')),
          sheet_length_mm integer, sheet_width_mm integer,
          gst_percent numeric(5,2) NOT NULL DEFAULT 18 CHECK (gst_percent >= 0 AND gst_percent <= 100),
          brand varchar(120) NOT NULL DEFAULT '',
          color varchar(120) NOT NULL DEFAULT '',
          has_grain boolean NOT NULL DEFAULT false,
          image_url text NOT NULL DEFAULT '',
          product_id uuid REFERENCES products (id) ON DELETE SET NULL,
          status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
          created_by uuid REFERENCES users (id) ON DELETE SET NULL,
          updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz
        )`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS imd_materials_org_code_uq ON imd_materials (organization_id, lower(code)) WHERE deleted_at IS NULL`);

      await q(`
        CREATE TABLE IF NOT EXISTS imd_item_options (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          catalog_item_id uuid NOT NULL REFERENCES imd_catalog_items (id) ON DELETE CASCADE,
          material_id uuid NOT NULL REFERENCES imd_materials (id) ON DELETE CASCADE,
          role varchar(12) NOT NULL CHECK (role IN ('carcass','shutter','back','finish','edge_band','any')),
          extra_rate numeric(14,2) NOT NULL DEFAULT 0,
          is_default boolean NOT NULL DEFAULT false,
          created_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (catalog_item_id, material_id, role)
        )`);

      await q(`
        CREATE TABLE IF NOT EXISTS imd_price_lists (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          name varchar(160) NOT NULL CHECK (length(btrim(name)) > 0),
          region varchar(120) NOT NULL DEFAULT '',
          channel varchar(60) NOT NULL DEFAULT '',
          is_default boolean NOT NULL DEFAULT false,
          valid_from date, valid_to date,
          status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
          created_by uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz
        )`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS imd_price_lists_one_default_uq ON imd_price_lists (organization_id) WHERE is_default AND deleted_at IS NULL`);

      await q(`
        CREATE TABLE IF NOT EXISTS imd_price_list_rates (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          price_list_id uuid NOT NULL REFERENCES imd_price_lists (id) ON DELETE CASCADE,
          target_kind varchar(10) NOT NULL CHECK (target_kind IN ('item','material')),
          target_id uuid NOT NULL,
          rate numeric(14,2) NOT NULL CHECK (rate >= 0),
          UNIQUE (price_list_id, target_kind, target_id)
        )`);

      await q(`
        CREATE TABLE IF NOT EXISTS imd_designs (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          project_id uuid NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
          lead_id uuid REFERENCES leads (id) ON DELETE SET NULL,
          name varchar(200) NOT NULL CHECK (length(btrim(name)) > 0),
          status varchar(20) NOT NULL DEFAULT 'draft'
            CHECK (status IN ('draft','ready','shared','changes_requested','quoted','approved','cancelled')),
          price_list_id uuid REFERENCES imd_price_lists (id) ON DELETE SET NULL,
          current_version integer NOT NULL DEFAULT 0,
          settings jsonb NOT NULL DEFAULT '{}'::jsonb,
          reference_files jsonb NOT NULL DEFAULT '[]'::jsonb,
          notes text NOT NULL DEFAULT '',
          assigned_to uuid REFERENCES users (id) ON DELETE SET NULL,
          created_by uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz
        )`);
      await q(`CREATE INDEX IF NOT EXISTS imd_designs_org_project_idx ON imd_designs (organization_id, project_id)`);

      await q(`
        CREATE TABLE IF NOT EXISTS imd_rooms (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          design_id uuid NOT NULL REFERENCES imd_designs (id) ON DELETE CASCADE,
          name varchar(160) NOT NULL CHECK (length(btrim(name)) > 0),
          room_type varchar(40) NOT NULL DEFAULT 'other',
          length_mm integer, width_mm integer, height_mm integer,
          reference_files jsonb NOT NULL DEFAULT '[]'::jsonb,
          notes text NOT NULL DEFAULT '',
          sort_order integer NOT NULL DEFAULT 0,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        )`);
      await q(`CREATE INDEX IF NOT EXISTS imd_rooms_design_idx ON imd_rooms (design_id)`);

      await q(`
        CREATE TABLE IF NOT EXISTS imd_room_items (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          design_id uuid NOT NULL REFERENCES imd_designs (id) ON DELETE CASCADE,
          room_id uuid NOT NULL REFERENCES imd_rooms (id) ON DELETE CASCADE,
          catalog_item_id uuid REFERENCES imd_catalog_items (id) ON DELETE SET NULL,
          name varchar(200) NOT NULL,
          width_mm integer, height_mm integer, depth_mm integer,
          qty numeric(10,2) NOT NULL DEFAULT 1 CHECK (qty > 0),
          materials jsonb NOT NULL DEFAULT '{}'::jsonb,
          rate_override numeric(14,2),
          discount_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_percent >= 0 AND discount_percent <= 100),
          gst_percent numeric(5,2),
          notes text NOT NULL DEFAULT '',
          sort_order integer NOT NULL DEFAULT 0,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        )`);
      await q(`CREATE INDEX IF NOT EXISTS imd_room_items_room_idx ON imd_room_items (room_id)`);
      await q(`CREATE INDEX IF NOT EXISTS imd_room_items_design_idx ON imd_room_items (design_id)`);

      await q(`
        CREATE TABLE IF NOT EXISTS imd_design_versions (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          design_id uuid NOT NULL REFERENCES imd_designs (id) ON DELETE CASCADE,
          version_no integer NOT NULL CHECK (version_no > 0),
          label varchar(200) NOT NULL DEFAULT '',
          snapshot jsonb NOT NULL,
          boq jsonb NOT NULL,
          totals jsonb NOT NULL,
          quotation_id uuid REFERENCES quotations (id) ON DELETE SET NULL,
          created_by uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (design_id, version_no)
        )`);

      await q(`
        CREATE TABLE IF NOT EXISTS imd_share_links (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          design_id uuid NOT NULL REFERENCES imd_designs (id) ON DELETE CASCADE,
          version_id uuid NOT NULL REFERENCES imd_design_versions (id) ON DELETE CASCADE,
          token_hash char(64) NOT NULL UNIQUE,
          allow_response boolean NOT NULL DEFAULT true,
          expires_at timestamptz NOT NULL,
          revoked_at timestamptz,
          view_count integer NOT NULL DEFAULT 0,
          last_viewed_at timestamptz,
          response varchar(20) CHECK (response IN ('approved','changes_requested')),
          response_note text NOT NULL DEFAULT '',
          responder_name varchar(160) NOT NULL DEFAULT '',
          responded_at timestamptz,
          created_by uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          CHECK ((response IS NULL) = (responded_at IS NULL))
        )`);
      await q(`CREATE INDEX IF NOT EXISTS imd_share_links_design_idx ON imd_share_links (organization_id, design_id)`);
    });
  },

  async down(queryInterface) {
    for (const t of TABLES) await queryInterface.sequelize.query(`DROP TABLE IF EXISTS ${t}`);
  }
};
