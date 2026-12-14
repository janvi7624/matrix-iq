'use strict';

// AI Client Acquisition — pitch existing clients from Client Master.
//
// Follow-up to 20261211190000-create-acquisition-mvp.js (already applied).
// Touches ONLY acquisition_prospects, additively:
//   - source may also be 'client_master' (column widened 10 -> 16 chars);
//   - client_key: the Client Master directory key of the existing client;
//   - client_context: a COMPANY-LEVEL snapshot (project counts, products
//     already supplied, owning staff). Contact names/phones/emails are never
//     stored here (D-51);
//   - one prospect per client per organisation.
// Existing rows keep source manual/csv/sample with NULL client columns, which
// satisfies every new CHECK. down() removes exactly what up() adds (and fails
// loudly, rather than deleting data, if client_master rows exist).

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q('ALTER TABLE acquisition_prospects ALTER COLUMN source TYPE varchar(16)');
      await q('ALTER TABLE acquisition_prospects DROP CONSTRAINT IF EXISTS acquisition_prospects_source_check');
      await q(`ALTER TABLE acquisition_prospects ADD CONSTRAINT acquisition_prospects_source_check
                 CHECK (source IN ('manual','csv','sample','client_master'))`);
      await q('ALTER TABLE acquisition_prospects ADD COLUMN IF NOT EXISTS client_key varchar(200)');
      await q('ALTER TABLE acquisition_prospects ADD COLUMN IF NOT EXISTS client_context jsonb');
      await q(`ALTER TABLE acquisition_prospects ADD CONSTRAINT acquisition_prospects_client_source_check
                 CHECK ((source = 'client_master') = (client_key IS NOT NULL AND client_context IS NOT NULL))`);
      await q(`ALTER TABLE acquisition_prospects ADD CONSTRAINT acquisition_prospects_client_context_check
                 CHECK (client_context IS NULL OR jsonb_typeof(client_context) = 'object')`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS acquisition_prospects_org_client_uq
                 ON acquisition_prospects (organization_id, client_key) WHERE client_key IS NOT NULL`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q('DROP INDEX IF EXISTS acquisition_prospects_org_client_uq');
      await q('ALTER TABLE acquisition_prospects DROP CONSTRAINT IF EXISTS acquisition_prospects_client_context_check');
      await q('ALTER TABLE acquisition_prospects DROP CONSTRAINT IF EXISTS acquisition_prospects_client_source_check');
      await q('ALTER TABLE acquisition_prospects DROP COLUMN IF EXISTS client_context');
      await q('ALTER TABLE acquisition_prospects DROP COLUMN IF EXISTS client_key');
      await q('ALTER TABLE acquisition_prospects DROP CONSTRAINT IF EXISTS acquisition_prospects_source_check');
      // Fails (and rolls back) if any client_master rows exist — deliberate.
      await q(`ALTER TABLE acquisition_prospects ADD CONSTRAINT acquisition_prospects_source_check
                 CHECK (source IN ('manual','csv','sample'))`);
      await q('ALTER TABLE acquisition_prospects ALTER COLUMN source TYPE varchar(10)');
    });
  }
};
