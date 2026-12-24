'use strict';

// Tamper-evident Platform audit log (docs/enterprise-saas-audit.md §17;
// brief §11 "Record immutable or tamper-resistant audit events").
//
// platform_audit_logs becomes append-only and hash-chained:
//   seq        1, 2, 3 … in write order (rows written before this migration
//              keep seq NULL: they are listed as "before the chain").
//   prev_hash  the hash of row seq − 1 ('' for the first chained row).
//   hash       SHA-256 over this row's content and prev_hash
//              (lib/platform/auditChain.ts). Changing, removing or reordering
//              any chained row breaks every hash after it.
// A trigger refuses UPDATE, DELETE and TRUNCATE outright. A database
// superuser can still disable it — the chain is what makes that visible.
//
// The foreign keys to platform_users / organizations are dropped: their
// ON DELETE SET NULL would rewrite audit rows (and so break the chain). The
// ids stay as recorded history.

module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q(`ALTER TABLE platform_audit_logs
      ADD COLUMN IF NOT EXISTS seq bigint,
      ADD COLUMN IF NOT EXISTS prev_hash varchar(64),
      ADD COLUMN IF NOT EXISTS hash varchar(64)`);
    await q('CREATE UNIQUE INDEX IF NOT EXISTS platform_audit_logs_seq_unique ON platform_audit_logs (seq) WHERE seq IS NOT NULL');
    await q(`DO $$
      DECLARE c record;
      BEGIN
        FOR c IN SELECT conname FROM pg_constraint
                 WHERE conrelid = 'platform_audit_logs'::regclass AND contype = 'f' LOOP
          EXECUTE format('ALTER TABLE platform_audit_logs DROP CONSTRAINT %I', c.conname);
        END LOOP;
      END $$`);
    await q(`CREATE OR REPLACE FUNCTION platform_audit_logs_append_only() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'platform_audit_logs is append-only (% refused)', TG_OP USING ERRCODE = '42501';
      END $$ LANGUAGE plpgsql`);
    await q('DROP TRIGGER IF EXISTS platform_audit_logs_no_change ON platform_audit_logs');
    await q(`CREATE TRIGGER platform_audit_logs_no_change BEFORE UPDATE OR DELETE ON platform_audit_logs
      FOR EACH ROW EXECUTE FUNCTION platform_audit_logs_append_only()`);
    await q('DROP TRIGGER IF EXISTS platform_audit_logs_no_truncate ON platform_audit_logs');
    await q(`CREATE TRIGGER platform_audit_logs_no_truncate BEFORE TRUNCATE ON platform_audit_logs
      FOR EACH STATEMENT EXECUTE FUNCTION platform_audit_logs_append_only()`);
  },

  async down(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q('DROP TRIGGER IF EXISTS platform_audit_logs_no_truncate ON platform_audit_logs');
    await q('DROP TRIGGER IF EXISTS platform_audit_logs_no_change ON platform_audit_logs');
    await q('DROP FUNCTION IF EXISTS platform_audit_logs_append_only()');
    await q('DROP INDEX IF EXISTS platform_audit_logs_seq_unique');
    await q('ALTER TABLE platform_audit_logs DROP COLUMN IF EXISTS hash, DROP COLUMN IF EXISTS prev_hash, DROP COLUMN IF EXISTS seq');
    // The foreign keys are not restored: actor and organization ids recorded
    // since may no longer exist, and restoring them could fail the rollback.
  }
};
