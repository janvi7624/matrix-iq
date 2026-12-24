'use strict';

// Lets a dedicated database's password reference point into the app vault
// (docs/enterprise-saas-audit.md §18).
//
// 20261219100000 allowed only env:, local: and aws-sm: in
// organization_database_configs.secret_ref, written before the vault existed.
// The vault (Phase 7) stores database passwords as vault:<id>, and approving
// an organization's database or password request writes that reference here,
// so on a real database every such approval failed this constraint. The unit
// tests use in-memory fakes that do not enforce CHECK constraints, which is
// why it was not caught; tests/unit/schemaConstraints.test.ts now checks the
// constraint against every reference kind the code can write.

const ALLOWED = "'^(env|local|vault|aws-sm):'";
const BEFORE = "'^(env|local|aws-sm):'";

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q('ALTER TABLE organization_database_configs DROP CONSTRAINT IF EXISTS odc_secret_ref_check');
    await q(`ALTER TABLE organization_database_configs ADD CONSTRAINT odc_secret_ref_check
      CHECK (secret_ref IS NULL OR secret_ref ~ ${ALLOWED})`);
  },

  async down(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    const [rows] = await q("SELECT COUNT(*)::int AS n FROM organization_database_configs WHERE secret_ref LIKE 'vault:%'");
    if (rows[0] && rows[0].n > 0) {
      throw new Error(
        `${rows[0].n} database configuration(s) use a vault password. Move them to an env: reference before rolling back this migration.`
      );
    }
    await q('ALTER TABLE organization_database_configs DROP CONSTRAINT IF EXISTS odc_secret_ref_check');
    await q(`ALTER TABLE organization_database_configs ADD CONSTRAINT odc_secret_ref_check
      CHECK (secret_ref IS NULL OR secret_ref ~ ${BEFORE})`);
  }
};
