'use strict';

// Regular PO Register — the extra details needed to print a PO in the
// standard purchase-order layout (Invoice To / Consignee / Supplier block,
// terms, rate × qty, GST, amount in words). All optional, so existing rows
// stay valid and the register still works with only PO Date / Number /
// Customer filled in. Read and written by lib/poRegisterStore.ts.
const TEXT_COLS = [
  'bill_to_address', 'bill_to_gstin', 'bill_to_state', 'bill_to_contact',
  'ship_to_address', 'ship_to_gstin', 'ship_to_state',
  'reference_no', 'payment_terms', 'delivery_terms', 'dispatched_through', 'destination', 'other_references',
  'item_note', 'unit', 'tax_mode', 'customer_pan', 'contact_details'
];

module.exports = {
  async up(queryInterface, Sequelize) {
    for (const col of TEXT_COLS) {
      await queryInterface.addColumn('po_register_entries', col, { type: Sequelize.TEXT, allowNull: false, defaultValue: '' });
    }
    await queryInterface.addColumn('po_register_entries', 'unit_rate', { type: Sequelize.DECIMAL(14, 2), allowNull: true });
    await queryInterface.addColumn('po_register_entries', 'tax_percent', { type: Sequelize.DECIMAL(5, 2), allowNull: true });
  },

  async down(queryInterface) {
    for (const col of [...TEXT_COLS, 'unit_rate', 'tax_percent']) {
      await queryInterface.removeColumn('po_register_entries', col);
    }
  }
};
