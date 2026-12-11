'use strict';

// Partial deliveries for the PO Register.
//
// A PO is rarely delivered in one go — six products might ship as three now
// and three ten days later, each with its own courier and tracking number.
// The existing single dispatch_date / dispatch_qty pair could only hold the
// LAST shipment, so the earlier one's date and tracking were overwritten.
//
// `dispatches` is one JSONB array per PO, oldest shipment first, each entry
// { id, date, tracking_id, carrier, items: [{model, qty}], invoice_number,
// note } — the same shape and precedent as the existing `line_items` column.
// The two legacy columns are KEPT and are now derived from this array (see
// poDispatchSummary in lib/poRegisterShared.ts), so the list, the Excel
// export and the PDF keep reading what they always read, and POs dispatched
// before this migration still show their recorded date and quantity.
//
// Idempotent, so a re-run on a database that already has the column is safe.
module.exports = {
  async up(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable('po_register_entries');
    if (!table.dispatches) {
      await queryInterface.addColumn('po_register_entries', 'dispatches', {
        type: Sequelize.JSONB,
        allowNull: false,
        defaultValue: []
      });
    }
    // Finding "what is still owed" means scanning open POs; a partial index
    // on the rows that actually have shipments keeps that cheap without
    // indexing the empty array every untouched PO carries.
    await queryInterface.sequelize.query(
      `CREATE INDEX IF NOT EXISTS po_register_dispatches_idx
         ON po_register_entries USING gin (dispatches)
         WHERE jsonb_array_length(dispatches) > 0`
    );
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP INDEX IF EXISTS po_register_dispatches_idx');
    const table = await queryInterface.describeTable('po_register_entries');
    if (table.dispatches) await queryInterface.removeColumn('po_register_entries', 'dispatches');
  }
};
