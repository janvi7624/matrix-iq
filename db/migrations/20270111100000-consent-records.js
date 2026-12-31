'use strict';

// Obedien consent management (docs/obedien.md).
//
//   consent_states  the last consent change Obedien sent us for each person and
//                   purpose. grant_revision decides whether a new event is
//                   newer; a repeated or late one is ignored (lib/obedien/events.ts).
//   consent_outbox  what we still have to tell Obedien: consents given on our
//                   own screens, unsubscribes, acknowledgements. A row is
//                   deleted once delivered (lib/obedien/reports.ts).
//
// Raw-SQL tables with no Sequelize model: organization_id is filtered and
// stamped explicitly.
//
// Additive only: two new tables. down() drops exactly what up() created.
//
// Before running: print host, port and database name and STOP unless the
// database is the one you mean to change.

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q(`
        CREATE TABLE IF NOT EXISTS consent_states (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          email varchar(320) NOT NULL,
          purpose_key varchar(120) NOT NULL,
          purpose_version integer,
          status varchar(10) NOT NULL CHECK (status IN ('GRANTED','WITHDRAWN','EXPIRED')),
          grant_revision bigint NOT NULL,
          last_delivery_id varchar(100) NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        )`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS consent_states_person_purpose_uq
                 ON consent_states (organization_id, email, purpose_key)`);
      await q(`
        CREATE TABLE IF NOT EXISTS consent_outbox (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          organization_id uuid NOT NULL REFERENCES organizations (id),
          kind varchar(20) NOT NULL CHECK (kind IN ('grant','withdrawal','acknowledgement')),
          payload jsonb NOT NULL,
          status varchar(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','failed')),
          attempts integer NOT NULL DEFAULT 0,
          next_attempt_at timestamptz NOT NULL DEFAULT now(),
          last_error varchar(100) NOT NULL DEFAULT '',
          created_at timestamptz NOT NULL DEFAULT now()
        )`);
      await q(`CREATE INDEX IF NOT EXISTS consent_outbox_due_idx
                 ON consent_outbox (organization_id, next_attempt_at) WHERE status = 'pending'`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query('DROP TABLE IF EXISTS consent_outbox', { transaction });
      await queryInterface.sequelize.query('DROP TABLE IF EXISTS consent_states', { transaction });
    });
  }
};
