'use strict';

// Marketing can propose a new deadline for a request ("we'll have it by this
// date"); the requester accepts it (needed_by_date moves) or keeps their own.
// One pending proposal at a time, stored as
//   { date, reason, by, byName, at }
// and cleared once the requester answers or edits the deadline themselves.
// Nullable JSONB, no backfill. Idempotent via describeTable.
module.exports = {
  async up(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable('marketing_requests');
    if (!table.deadline_proposal) {
      await queryInterface.addColumn('marketing_requests', 'deadline_proposal', {
        type: Sequelize.JSONB,
        allowNull: true
      });
    }
  },

  async down(queryInterface) {
    const table = await queryInterface.describeTable('marketing_requests');
    if (table.deadline_proposal) await queryInterface.removeColumn('marketing_requests', 'deadline_proposal');
  }
};
