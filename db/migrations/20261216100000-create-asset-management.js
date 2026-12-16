'use strict';

// HR → Asset Management.
//
//   asset_master     the list of asset names (department + description) that
//                    the "assign asset" dropdown offers. Seeded per
//                    organization on first use by lib/assetStore.ts (so orgs
//                    created after this migration get it too), not here.
//   employee_assets  one row per asset issued to an employee. A replacement or
//                    re-issue never edits the old row's asset details: the old
//                    row is closed (status 'replaced') and a new row is created
//                    that points back at it (replaces_id), so the history stays.
//   asset_handlers   who besides admins and the HR manager may maintain assets,
//                    and for which employees (all / departments / named people).
//                    Managed by admins from the Asset Management screen.
//                    (Superseded: 20261216120000-asset-handlers-by-asset-department.js
//                    switches handlers to asset departments. This file is kept
//                    exactly as it was applied.)
//
// Every table carries organization_id; lib/assetStore.ts filters and stamps it
// explicitly on every statement (it does not rely on the TENANT_SCOPING hooks).
// Raw-SQL tables with no Sequelize model, like vendor_assessments.
//
// Additive only: three new tables, nothing existing is touched. down() drops
// exactly what up() created.

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });

      await q(`
        CREATE TABLE IF NOT EXISTS asset_master (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          department varchar(60) NOT NULL CHECK (length(btrim(department)) > 0),
          description varchar(120) NOT NULL CHECK (length(btrim(description)) > 0),
          sort_order integer NOT NULL DEFAULT 0,
          is_active boolean NOT NULL DEFAULT true,
          created_by uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        )`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS asset_master_org_name_uq
                 ON asset_master (organization_id, lower(department), lower(description))`);

      await q(`
        CREATE TABLE IF NOT EXISTS employee_assets (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          employee_id uuid NOT NULL REFERENCES users (id),
          asset_master_id uuid REFERENCES asset_master (id) ON DELETE SET NULL,
          asset_department varchar(60) NOT NULL,
          asset_description varchar(120) NOT NULL,
          brand_model varchar(160) NOT NULL DEFAULT '',
          serial_no varchar(120) NOT NULL DEFAULT '',
          condition varchar(10) NOT NULL CHECK (condition IN ('new','old')),
          issue_date date NOT NULL,
          handover_date date,
          status varchar(12) NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','returned','replaced')),
          replaces_id uuid REFERENCES employee_assets (id) ON DELETE SET NULL,
          remarks text NOT NULL DEFAULT '',
          created_by uuid REFERENCES users (id) ON DELETE SET NULL,
          updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz,
          CHECK (handover_date IS NULL OR handover_date >= issue_date),
          CHECK ((status = 'issued') = (handover_date IS NULL))
        )`);
      await q('CREATE INDEX IF NOT EXISTS employee_assets_org_employee_idx ON employee_assets (organization_id, employee_id)');
      await q('CREATE INDEX IF NOT EXISTS employee_assets_replaces_idx ON employee_assets (replaces_id)');

      await q(`
        CREATE TABLE IF NOT EXISTS asset_handlers (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
          scope varchar(12) NOT NULL CHECK (scope IN ('all','departments','employees')),
          department_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(department_ids) = 'array'),
          employee_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(employee_ids) = 'array'),
          created_by uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (organization_id, user_id)
        )`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q('DROP TABLE IF EXISTS asset_handlers');
      await q('DROP TABLE IF EXISTS employee_assets');
      await q('DROP TABLE IF EXISTS asset_master');
    });
  }
};
