'use strict';

// Phase 5 — per-organization file storage on S3 (docs/enterprise-saas-audit.md §13).
// Control plane (shared database only).
//
// organization_storage_configs   where an organization's NEW files are written:
//                                the shared store (no row, or mode 'shared'),
//                                a NANTA-owned bucket for this organization, or
//                                a bucket in the customer's own AWS account.
//                                No credentials here: NANTA's S3 principal is
//                                granted access by the bucket's policy.
//   expected_bucket_owner        the bucket's AWS account; sent on EVERY S3
//                                request (ExpectedBucketOwner) so a bucket of
//                                the same name in another account is refused.
//   ownership_token              the customer proves control of the bucket by
//                                placing it in <prefix>.matrixiq-ownership —
//                                the ExternalId equivalent for this model.
//   activated_at                 set once the configuration has received
//                                files. From then on its location is locked:
//                                it stays readable even when disabled, so no
//                                file is ever orphaned.

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`CREATE TABLE IF NOT EXISTS organization_storage_configs (
      organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
      mode varchar(20) NOT NULL DEFAULT 'shared',
      bucket varchar(63),
      region varchar(32),
      prefix varchar(200) NOT NULL DEFAULT '',
      kms_key_arn varchar(300),
      expected_bucket_owner varchar(12),
      ownership_token varchar(64) NOT NULL,
      status varchar(12) NOT NULL DEFAULT 'draft',
      version integer NOT NULL DEFAULT 1,
      activated_at timestamptz,
      last_checked_at timestamptz,
      last_check_ok boolean,
      last_check_version integer,
      created_by varchar(255) NOT NULL DEFAULT '',
      updated_by varchar(255) NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      CONSTRAINT osc_mode_check CHECK (mode IN ('shared','nanta_dedicated','customer_s3')),
      CONSTRAINT osc_status_check CHECK (status IN ('draft','verified','active','disabled','error')),
      CONSTRAINT osc_owner_check CHECK (expected_bucket_owner IS NULL OR expected_bucket_owner ~ '^[0-9]{12}$'),
      CONSTRAINT osc_bucket_check CHECK (mode = 'shared' OR (bucket IS NOT NULL AND region IS NOT NULL)),
      CONSTRAINT osc_customer_check CHECK (mode <> 'customer_s3' OR expected_bucket_owner IS NOT NULL),
      CONSTRAINT osc_active_check CHECK (status <> 'active' OR (mode <> 'shared' AND activated_at IS NOT NULL))
    )`);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS organization_storage_configs');
  }
};
