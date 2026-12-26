'use strict';

// AI Client Acquisition — company discovery (phase 1b).
//
// Applied to the shared database on 2026-12-26 with the owner's approval. A
// dedicated database still needs npm run db:migrate:org -- <orgId>.
//
//   - acquisition_discovery_searches: one row per search sent to the map
//     service. It is the cache (the same search is not sent twice in 30 days),
//     the daily limit's counter, and the record that "add these companies"
//     reads from, so the browser never supplies company data.
//     Company-level only: no phone, email or person is stored (lib/acquisition/
//     discovery/overpass.ts drops them).
//   - acquisition_prospects.source may also be 'discovery'.
//
// Additive only. down() drops the table, and fails loudly rather than deleting
// data if any prospect came from discovery.

const setSources = (list) => [
  'ALTER TABLE acquisition_prospects DROP CONSTRAINT IF EXISTS acquisition_prospects_source_check',
  `ALTER TABLE acquisition_prospects ADD CONSTRAINT acquisition_prospects_source_check CHECK (source IN (${list}))`
];

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q(`
        CREATE TABLE IF NOT EXISTS acquisition_discovery_searches (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          provider varchar(20) NOT NULL,
          city varchar(80) NOT NULL,
          city_key varchar(80) NOT NULL,                                       -- lower-cased, for the cache lookup
          category varchar(40) NOT NULL,
          status varchar(10) NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','failed')),
          result jsonb CHECK (result IS NULL OR jsonb_typeof(result) = 'object'),
          created_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (organization_id, id),
          CONSTRAINT acquisition_discovery_done_has_result CHECK (status <> 'done' OR result IS NOT NULL)
        )`);
      await q(`CREATE INDEX IF NOT EXISTS acquisition_discovery_searches_org_idx
                 ON acquisition_discovery_searches (organization_id, created_at DESC)`);
      for (const sql of setSources("'manual','csv','sample','client_master','discovery'")) await q(sql);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      for (const sql of setSources("'manual','csv','sample','client_master'")) await q(sql);
      await q('DROP TABLE IF EXISTS acquisition_discovery_searches');
    });
  }
};
