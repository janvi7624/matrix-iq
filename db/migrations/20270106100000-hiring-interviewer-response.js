'use strict';

// HR → Hiring: interviewers answer from their own screen.
//
// Additive only: three nullable/defaulted columns on hiring_interviewers.
// An interviewer's Approve / Reject is the existing `recommendation`
// ('hire' / 'no_hire'); what is new is their request to move the interview:
//   reschedule_proposed_at   the time they suggest
//   reschedule_note          why
//   reschedule_requested_at  when they asked (NULL = no open request)
// HR applying a new time, or dismissing the request, clears all three.
//
// Before running: print host, port and database name and STOP unless the
// database is the one you mean to change (see 20270104100000-chatbot-foundation.js).

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q('ALTER TABLE hiring_interviewers ADD COLUMN IF NOT EXISTS reschedule_proposed_at timestamptz');
      await q("ALTER TABLE hiring_interviewers ADD COLUMN IF NOT EXISTS reschedule_note text NOT NULL DEFAULT ''");
      await q('ALTER TABLE hiring_interviewers ADD COLUMN IF NOT EXISTS reschedule_requested_at timestamptz');
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const q = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await q('ALTER TABLE hiring_interviewers DROP COLUMN IF EXISTS reschedule_requested_at');
      await q('ALTER TABLE hiring_interviewers DROP COLUMN IF EXISTS reschedule_note');
      await q('ALTER TABLE hiring_interviewers DROP COLUMN IF EXISTS reschedule_proposed_at');
    });
  }
};
