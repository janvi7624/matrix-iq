'use strict';

// Soft delete everywhere.
//
// Until now 17 kinds of record were removed for good when someone pressed
// Delete (reimbursements and sheets, admin / office expenses, travel requests,
// celebrations, festivals, feedback forms, catalog overrides, PO register,
// vendor assessments, acquisition prospects, appreciations, the asset master
// and asset handlers, platform announcements and feature flags). This adds a
// deleted-at stamp to each of those tables, so a delete now hides the row
// instead of erasing it, and Admin → Trash can put it back (organization
// tables only — festivals and the platform tables have no organization, so
// they are soft-deleted but not shown in any organization's Trash).
//
// Unique indexes become "unique among live rows" (… WHERE deleted_at IS NULL):
// otherwise a deleted row would block creating its replacement — e.g. an
// employee could never file a new reimbursement sheet for a month whose sheet
// was deleted, or an asset name could never be added back.
//
// product_catalog_overrides uses camelCase timestamps (createdAt), so its
// column is "deletedAt"; every other table here is snake_case.
//
// Additive. down() refuses while any row is soft-deleted (dropping the column
// would silently bring those rows back to life); empty the trash first.

const SNAKE_TABLES = [
  'reimbursements',
  'reimbursement_sheets',
  'office_operation_expenses',
  'travel_schedule',
  'company_celebrations',
  'company_celebration_categories',
  'festivals',
  'product_feedback_forms',
  'po_register_entries',
  'vendor_assessments',
  'acquisition_prospects',
  'employee_appreciations',
  'asset_master',
  'asset_handlers',
  'platform_announcements',
  'platform_feature_flags'
];

const COLUMN = (table) => (table === 'product_catalog_overrides' ? '"deletedAt"' : 'deleted_at');
const ALL_TABLES = [...SNAKE_TABLES, 'product_catalog_overrides'];

// name, table, columns (SQL), extra predicate (besides the deleted filter)
const UNIQUE_INDEXES = [
  ['reimbursement_sheets_created_by_year_month', 'reimbursement_sheets', 'created_by, year, month', null],
  ['company_celebration_categories_key_unique', 'company_celebration_categories', 'organization_id, key', null],
  ['festivals_key_unique', 'festivals', 'key', null],
  ['product_catalog_overrides_catalog_product_key_uq', 'product_catalog_overrides', 'organization_id, catalog, "productKey"', null],
  ['acquisition_prospects_org_key_uq', 'acquisition_prospects', 'organization_id, company_key', null],
  ['acquisition_prospects_org_domain_uq', 'acquisition_prospects', 'organization_id, website_domain', "(website_domain)::text <> ''::text"],
  ['acquisition_prospects_org_client_uq', 'acquisition_prospects', 'organization_id, client_key', 'client_key IS NOT NULL'],
  ['asset_master_org_name_uq', 'asset_master', 'organization_id, lower((department)::text), lower((description)::text)', null]
];

async function tableExists(q, table) {
  const [[row]] = await q(`SELECT to_regclass('public.${table}') IS NOT NULL AS ok`);
  return row.ok;
}

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });

      for (const table of ALL_TABLES) {
        if (!(await tableExists(q, table))) continue;
        await q(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS ${COLUMN(table)} timestamptz`);
      }

      for (const [name, table, columns, extra] of UNIQUE_INDEXES) {
        if (!(await tableExists(q, table))) continue;
        const where = [extra, `${COLUMN(table)} IS NULL`].filter(Boolean).join(' AND ');
        await q(`DROP INDEX IF EXISTS "${name}"`);
        await q(`CREATE UNIQUE INDEX "${name}" ON "${table}" (${columns}) WHERE ${where}`);
      }

      // asset_handlers' one-handler-per-person rule is a table constraint, not a bare index.
      if (await tableExists(q, 'asset_handlers')) {
        await q('ALTER TABLE asset_handlers DROP CONSTRAINT IF EXISTS asset_handlers_organization_id_user_id_key');
        await q('CREATE UNIQUE INDEX IF NOT EXISTS asset_handlers_org_user_live_uq ON asset_handlers (organization_id, user_id) WHERE deleted_at IS NULL');
      }
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });

      for (const table of ALL_TABLES) {
        if (!(await tableExists(q, table))) continue;
        const [[{ n }]] = await q(`SELECT count(*)::int AS n FROM "${table}" WHERE ${COLUMN(table)} IS NOT NULL`);
        if (n > 0) throw new Error(`${table} has ${n} soft-deleted row(s); restore or permanently delete them before reverting this migration.`);
      }

      if (await tableExists(q, 'asset_handlers')) {
        await q('DROP INDEX IF EXISTS asset_handlers_org_user_live_uq');
        await q('ALTER TABLE asset_handlers ADD CONSTRAINT asset_handlers_organization_id_user_id_key UNIQUE (organization_id, user_id)');
      }
      for (const [name, table, columns, extra] of UNIQUE_INDEXES) {
        if (!(await tableExists(q, table))) continue;
        await q(`DROP INDEX IF EXISTS "${name}"`);
        await q(`CREATE UNIQUE INDEX "${name}" ON "${table}" (${columns})${extra ? ` WHERE ${extra}` : ''}`);
      }
      for (const table of ALL_TABLES) {
        if (!(await tableExists(q, table))) continue;
        await q(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS ${COLUMN(table)}`);
      }
    });
  }
};
