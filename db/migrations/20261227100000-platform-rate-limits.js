'use strict';

// Rate limits and sign-in lockouts kept in the shared database
// (docs/enterprise-saas-audit.md §20), so a restart doesn't clear them and
// every app instance sees the same counts.
//
// One row per counted attempt. `bucket` is the SHA-256 (hex) of the limit's
// key ("email:…", "ip:…", "infra-net:<org>"…), never the key itself, so no
// email address or IP address is stored here; the CHECK makes that a rule.
// Global, control-plane table: the platform_ prefix keeps it out of a move to
// a dedicated database. Rows older than a day are pruned by the server.

const BUCKET_RE = '^[0-9a-f]{64}$';

module.exports = {
  BUCKET_RE,
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS platform_rate_limit_hits (
        id bigserial PRIMARY KEY,
        bucket text NOT NULL,
        hit_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT platform_rate_limit_hits_bucket_check CHECK (bucket ~ '${BUCKET_RE}')
      )`);
    await queryInterface.sequelize.query(
      'CREATE INDEX IF NOT EXISTS platform_rate_limit_hits_bucket_at ON platform_rate_limit_hits (bucket, hit_at)'
    );
    await queryInterface.sequelize.query('CREATE INDEX IF NOT EXISTS platform_rate_limit_hits_at ON platform_rate_limit_hits (hit_at)');
  },
  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS platform_rate_limit_hits');
  }
};
