'use strict';

// Phase 6 — moving an organization's data between databases
// (docs/enterprise-saas-audit.md §4 "Shared → dedicated migration", §14).
// Control plane (shared database only).
//
// database_migrations        one row per move. At most one unfinished move per
//                            organization (partial unique index). Holds the
//                            copy plan and the per-table row counts and
//                            checksums from both sides.
// database_migration_logs    every step, as it happens.
// organization_write_locks   'migrating'       — no writes for this
//                                                organization anywhere
//                                                (copy, verify, rollback);
//                            'source_retained' — after cut-over: its old rows
//                                                in the shared database are
//                                                read-only, kept for rollback.

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q(`CREATE TABLE IF NOT EXISTS database_migrations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      direction varchar(20) NOT NULL DEFAULT 'to_dedicated',
      config_version integer NOT NULL,
      status varchar(20) NOT NULL DEFAULT 'running',
      step varchar(30) NOT NULL DEFAULT 'lock',
      plan jsonb,
      source_checksums jsonb,
      target_checksums jsonb,
      rows_copied bigint NOT NULL DEFAULT 0,
      error text,
      started_by varchar(255) NOT NULL DEFAULT '',
      cut_over_at timestamptz,
      cut_over_by varchar(255),
      retain_until timestamptz,
      finished_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      CONSTRAINT dm_direction_check CHECK (direction IN ('to_dedicated')),
      CONSTRAINT dm_status_check CHECK (status IN ('running','verified','failed','cut_over','rolling_back','rolled_back','aborted'))
    )`);
    await q(`CREATE UNIQUE INDEX IF NOT EXISTS database_migrations_one_open_per_org
      ON database_migrations (organization_id) WHERE status IN ('running','verified','cut_over','rolling_back')`);

    await q(`CREATE TABLE IF NOT EXISTS database_migration_logs (
      id bigserial PRIMARY KEY,
      migration_id uuid NOT NULL REFERENCES database_migrations(id) ON DELETE CASCADE,
      at timestamptz NOT NULL DEFAULT NOW(),
      step varchar(30) NOT NULL,
      level varchar(8) NOT NULL DEFAULT 'info',
      message text NOT NULL,
      details jsonb,
      CONSTRAINT dml_level_check CHECK (level IN ('info','warn','error'))
    )`);
    await q('CREATE INDEX IF NOT EXISTS database_migration_logs_migration_idx ON database_migration_logs (migration_id, id)');

    await q(`CREATE TABLE IF NOT EXISTS organization_write_locks (
      organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
      kind varchar(20) NOT NULL,
      migration_id uuid REFERENCES database_migrations(id) ON DELETE SET NULL,
      reason text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT NOW(),
      CONSTRAINT owl_kind_check CHECK (kind IN ('migrating','source_retained'))
    )`);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS organization_write_locks');
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS database_migration_logs');
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS database_migrations');
  }
};
