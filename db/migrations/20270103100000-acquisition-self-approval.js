'use strict';

// The sales person who owns a prospect may now approve their own AI pitch
// (lib/acquisition/intelligence.ts pitchActionAllowed). The original table
// forbade that in the database too — CHECK (decided_by_id <> created_by_id),
// an unnamed constraint — so it is found by its definition and dropped.
// down() puts it back; it fails if self-approved rows exist by then, which is
// the honest outcome.
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      DO $$
      DECLARE c text;
      BEGIN
        FOR c IN
          SELECT conname FROM pg_constraint
           WHERE conrelid = 'acquisition_pitches'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%decided_by_id <> created_by_id%'
        LOOP
          EXECUTE format('ALTER TABLE acquisition_pitches DROP CONSTRAINT %I', c);
        END LOOP;
      END $$;`);
  },
  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE acquisition_pitches ADD CONSTRAINT acquisition_pitches_author_not_decider
        CHECK (decided_by_id IS NULL OR decided_by_id <> created_by_id)`);
  }
};
