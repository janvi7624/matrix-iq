'use strict';

/**
 * Per-quotation terms & conditions choice: which standard terms were
 * un-ticked, and the rep's own custom terms (each with its own tick) — so a
 * re-downloaded PDF prints exactly the same terms. Nullable JSONB; NULL means
 * "all standard terms, no custom ones" (every existing quotation).
 * Idempotent (describeTable-guarded).
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable('quotations');
    if (!table.terms_json) await queryInterface.addColumn('quotations', 'terms_json', { type: Sequelize.JSONB, allowNull: true });
  },

  async down(queryInterface) {
    const table = await queryInterface.describeTable('quotations');
    if (table.terms_json) await queryInterface.removeColumn('quotations', 'terms_json');
  }
};
