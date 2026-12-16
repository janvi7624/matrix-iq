'use strict';

// HR → Asset Management, follow-up to 20261216100000-create-asset-management.js
// (already applied).
//
// Asset handlers are now granted by ASSET department — "Ravi handles IT
// items, Meera handles Admin items" — instead of by employee. A handler issues
// their items to any employee and sees only those items' records
// (lib/assetAccess.ts, lib/assetStore.ts).
//
//   asset_handlers:  scope / department_ids / employee_ids  ->  asset_departments
//                    (Asset Master department names, matched case-insensitively)
//   employee_assets: index on the asset department, which every handler's
//                    list and report now filter by.
//
// up() refuses to run if handlers already exist: an employee-based grant has
// no faithful asset-department equivalent, and silently dropping it would
// remove someone's access. Remove them in the app first. down() restores the
// previous columns (again only on an empty table).

async function assertNoHandlers(q) {
  const [[{ n }]] = await q('SELECT count(*)::int AS n FROM asset_handlers');
  if (n > 0) throw new Error(`asset_handlers has ${n} row(s) — remove those handlers in the app, then run this migration again.`);
}

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await assertNoHandlers(q);
      await q('ALTER TABLE asset_handlers DROP COLUMN IF EXISTS scope');
      await q('ALTER TABLE asset_handlers DROP COLUMN IF EXISTS department_ids');
      await q('ALTER TABLE asset_handlers DROP COLUMN IF EXISTS employee_ids');
      await q(`ALTER TABLE asset_handlers ADD COLUMN IF NOT EXISTS asset_departments jsonb NOT NULL DEFAULT '[]'::jsonb`);
      await q(`ALTER TABLE asset_handlers ADD CONSTRAINT asset_handlers_asset_departments_check
                 CHECK (jsonb_typeof(asset_departments) = 'array' AND jsonb_array_length(asset_departments) > 0)`);
      await q('CREATE INDEX IF NOT EXISTS employee_assets_org_asset_dept_idx ON employee_assets (organization_id, lower(asset_department))');
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await assertNoHandlers(q);
      await q('DROP INDEX IF EXISTS employee_assets_org_asset_dept_idx');
      await q('ALTER TABLE asset_handlers DROP CONSTRAINT IF EXISTS asset_handlers_asset_departments_check');
      await q('ALTER TABLE asset_handlers DROP COLUMN IF EXISTS asset_departments');
      await q(`ALTER TABLE asset_handlers ADD COLUMN scope varchar(12) NOT NULL CHECK (scope IN ('all','departments','employees'))`);
      await q(`ALTER TABLE asset_handlers ADD COLUMN department_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(department_ids) = 'array')`);
      await q(`ALTER TABLE asset_handlers ADD COLUMN employee_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(employee_ids) = 'array')`);
    });
  }
};
