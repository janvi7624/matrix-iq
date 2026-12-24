'use strict';

// Phase 4 — infrastructure abstraction (docs/enterprise-saas-audit.md §4, §5.4).
// Control-plane tables (shared database only; never routed).
//
// organization_database_configs   where one organization's data lives: the
//                                 shared database (no row, or mode 'shared'),
//                                 or a dedicated PostgreSQL. Holds connection
//                                 coordinates and a SECRET REFERENCE — never a
//                                 password, URL or key. `version` changes on
//                                 every edit so the router drops a stale pool.
//                                 Only status 'active' is routed to; reaching
//                                 it is the Phase 6 cut-over (data copied and
//                                 verified first).
// infrastructure_secrets          ciphertext only (AES-256-GCM, key outside the
//                                 database) for development and test; refused
//                                 in production, where references are env: (or
//                                 a secrets manager, Phase 5).
// infrastructure_health_checks    connection tests and periodic checks.

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);

    await q(`CREATE TABLE IF NOT EXISTS infrastructure_secrets (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
      purpose varchar(40) NOT NULL,
      iv varchar(32) NOT NULL,
      tag varchar(32) NOT NULL,
      ciphertext text NOT NULL,
      key_id varchar(8) NOT NULL,
      created_by varchar(255) NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT NOW(),
      revoked_at timestamptz
    )`);

    await q(`CREATE TABLE IF NOT EXISTS organization_database_configs (
      organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
      mode varchar(10) NOT NULL DEFAULT 'shared',
      provider varchar(20) NOT NULL DEFAULT 'nanta_managed',
      host varchar(255),
      port integer NOT NULL DEFAULT 5432,
      database_name varchar(63),
      username varchar(63),
      secret_ref varchar(300),
      tls_mode varchar(12) NOT NULL DEFAULT 'verify-full',
      ca_cert_ref varchar(300),
      allow_private_network boolean NOT NULL DEFAULT false,
      pool_max integer NOT NULL DEFAULT 3,
      statement_timeout_ms integer NOT NULL DEFAULT 30000,
      status varchar(12) NOT NULL DEFAULT 'draft',
      version integer NOT NULL DEFAULT 1,
      schema_version varchar(120),
      last_checked_at timestamptz,
      last_check_ok boolean,
      created_by varchar(255) NOT NULL DEFAULT '',
      updated_by varchar(255) NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      CONSTRAINT odc_mode_check CHECK (mode IN ('shared','dedicated')),
      CONSTRAINT odc_provider_check CHECK (provider IN ('nanta_managed','customer_managed','aws_rds','on_prem')),
      CONSTRAINT odc_tls_check CHECK (tls_mode IN ('disable','require','verify-full')),
      CONSTRAINT odc_status_check CHECK (status IN ('draft','validated','ready','active','disabled','error')),
      CONSTRAINT odc_pool_check CHECK (pool_max BETWEEN 1 AND 10),
      CONSTRAINT odc_timeout_check CHECK (statement_timeout_ms BETWEEN 1000 AND 600000),
      CONSTRAINT odc_port_check CHECK (port BETWEEN 1 AND 65535),
      CONSTRAINT odc_secret_ref_check CHECK (secret_ref IS NULL OR secret_ref ~ '^(env|local|aws-sm):'),
      CONSTRAINT odc_dedicated_check CHECK (mode = 'shared' OR (host IS NOT NULL AND database_name IS NOT NULL AND username IS NOT NULL AND secret_ref IS NOT NULL)),
      CONSTRAINT odc_active_check CHECK (status <> 'active' OR (mode = 'dedicated' AND schema_version IS NOT NULL))
    )`);

    await q(`CREATE TABLE IF NOT EXISTS infrastructure_health_checks (
      id bigserial PRIMARY KEY,
      organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      target varchar(20) NOT NULL DEFAULT 'database',
      config_version integer,
      ok boolean NOT NULL,
      latency_ms integer,
      server_version varchar(120),
      tls boolean,
      schema_version varchar(120),
      message text NOT NULL DEFAULT '',
      checked_by varchar(255) NOT NULL DEFAULT '',
      checked_at timestamptz NOT NULL DEFAULT NOW()
    )`);
    await q('CREATE INDEX IF NOT EXISTS infrastructure_health_checks_org_idx ON infrastructure_health_checks (organization_id, checked_at DESC)');
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS infrastructure_health_checks');
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS organization_database_configs');
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS infrastructure_secrets');
  }
};
