'use strict';

// Moving an organization's files between NANTA's shared S3 store and its own
// bucket (docs/enterprise-saas-audit.md §30). Control plane (the
// infrastructure_ prefix keeps it in the shared database during a database
// move).
//
// infrastructure_file_moves   one row per move, with its progress. At most one
//                             running move per organization (partial unique
//                             index). Files are copied, never deleted: the
//                             source keeps its copy.

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q(`CREATE TABLE IF NOT EXISTS infrastructure_file_moves (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      direction varchar(10) NOT NULL,
      status varchar(10) NOT NULL DEFAULT 'running',
      step varchar(30) NOT NULL DEFAULT 'start',
      files_total integer NOT NULL DEFAULT 0,
      files_copied integer NOT NULL DEFAULT 0,
      files_skipped integer NOT NULL DEFAULT 0,
      bytes_copied bigint NOT NULL DEFAULT 0,
      message text,
      error text,
      started_by varchar(255) NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      finished_at timestamptz,
      CONSTRAINT ifm_direction_check CHECK (direction IN ('to_own','to_nanta')),
      CONSTRAINT ifm_status_check CHECK (status IN ('running','done','failed'))
    )`);
    await q(`CREATE UNIQUE INDEX IF NOT EXISTS ifm_one_running ON infrastructure_file_moves (organization_id) WHERE status = 'running'`);
    await q(`CREATE INDEX IF NOT EXISTS ifm_org_created ON infrastructure_file_moves (organization_id, created_at DESC)`);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS infrastructure_file_moves');
  }
};
