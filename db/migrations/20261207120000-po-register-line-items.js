'use strict';

// Regular PO Register — several products on one PO, each with its own model,
// qty and rate (see lib/poRegisterShared.ts PoLineItem). Stored as a JSONB
// list; the existing item_description / po_qty / unit_rate columns are kept
// filled as the summary (models, total qty) so the list, Excel export and
// older rows keep working unchanged.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('po_register_entries', 'line_items', {
      type: Sequelize.JSONB,
      allowNull: false,
      defaultValue: Sequelize.literal("'[]'::jsonb")
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('po_register_entries', 'line_items');
  }
};
