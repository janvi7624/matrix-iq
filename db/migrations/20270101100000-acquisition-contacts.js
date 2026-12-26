'use strict';

// AI Client Acquisition — named contact people on a prospect (phase 1a).
//
// Applied to the shared database on 2026-12-26 with the owner's approval. A
// dedicated database still needs npm run db:migrate:org -- <orgId>.
//
// SUPERSEDES D-51 for this one table. The product owner decided on 2026-12-26
// to hold named contacts. acquisition_prospects itself stays company-level:
// its free-text fields still refuse emails and phone numbers, so personal data
// has exactly one home and exactly one place to erase it from.
//
// What the database itself guarantees:
//   - at most TWO live contacts per prospect (slot 1 or 2, unique);
//   - a removed contact holds no personal data. Removal blanks the person's
//     details and keeps an empty tombstone, so an erasure request under the
//     DPDP Act is met by the ordinary "remove", not by a hidden row that still
//     has everything in it. This is why contacts are NOT in Admin → Trash;
//   - an address nobody has checked can only be 'unchecked'. Nothing sends to
//     these contacts: that waits for email verification (phase 2).
//
// Isolation: organization_id on every row, and a COMPOSITE foreign key
// (organization_id, prospect_id), as in 20261211190000-create-acquisition-mvp.js.
//
// Additive only: one new table. down() drops it.

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q(`
        CREATE TABLE IF NOT EXISTS acquisition_contacts (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          prospect_id uuid NOT NULL,
          slot smallint NOT NULL CHECK (slot IN (1, 2)),
          name varchar(120) NOT NULL DEFAULT '',
          designation varchar(120) NOT NULL DEFAULT '',
          email varchar(160) NOT NULL DEFAULT '',                              -- lower-cased by the app
          email_status varchar(10) NOT NULL DEFAULT 'unchecked'
            CHECK (email_status IN ('unchecked','verified','risky','guess','invalid')),
          phone varchar(20) NOT NULL DEFAULT '',                               -- digits, optional leading +
          source varchar(16) NOT NULL CHECK (source IN ('manual','csv','discovery')),
          created_by_id uuid REFERENCES users (id) ON DELETE SET NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          deleted_at timestamptz,
          UNIQUE (organization_id, id),
          FOREIGN KEY (organization_id, prospect_id) REFERENCES acquisition_prospects (organization_id, id) ON DELETE CASCADE,
          CONSTRAINT acquisition_contacts_live_check
            CHECK (deleted_at IS NOT NULL OR (length(btrim(name)) > 0 AND (email <> '' OR phone <> ''))),
          CONSTRAINT acquisition_contacts_erased_check
            CHECK (deleted_at IS NULL OR (name = '' AND designation = '' AND email = '' AND phone = '')),
          CONSTRAINT acquisition_contacts_no_email_unchecked
            CHECK (email <> '' OR email_status = 'unchecked')
        )`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS acquisition_contacts_slot_uq
                 ON acquisition_contacts (organization_id, prospect_id, slot) WHERE deleted_at IS NULL`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS acquisition_contacts_email_uq
                 ON acquisition_contacts (organization_id, prospect_id, email) WHERE deleted_at IS NULL AND email <> ''`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS acquisition_contacts');
  }
};
