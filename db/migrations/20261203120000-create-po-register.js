'use strict';

// Regular PO Register — one row per customer purchase order line, tracked
// from order to dispatch to invoice. Columns follow the "Regular PO Register"
// sheet one to one (Sr No is the row's position, not stored). Read and
// written only by lib/poRegisterStore.ts.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('po_register_entries', {
      id: { type: Sequelize.UUID, defaultValue: Sequelize.literal('gen_random_uuid()'), primaryKey: true, allowNull: false },
      po_date: { type: Sequelize.DATEONLY, allowNull: false },
      po_number: { type: Sequelize.STRING(120), allowNull: false },
      customer_name: { type: Sequelize.STRING(255), allowNull: false },
      item_description: { type: Sequelize.TEXT, allowNull: false, defaultValue: '' },
      po_qty: { type: Sequelize.DECIMAL(14, 2), allowNull: true },
      delivery_date: { type: Sequelize.DATEONLY, allowNull: true },
      order_status: { type: Sequelize.STRING(30), allowNull: false, defaultValue: 'pending' },
      dispatch_date: { type: Sequelize.DATEONLY, allowNull: true },
      dispatch_qty: { type: Sequelize.DECIMAL(14, 2), allowNull: true },
      invoice_number: { type: Sequelize.STRING(120), allowNull: false, defaultValue: '' },
      invoice_date: { type: Sequelize.DATEONLY, allowNull: true },
      remarks: { type: Sequelize.TEXT, allowNull: false, defaultValue: '' },
      created_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'SET NULL' },
      created_by_name: { type: Sequelize.STRING(255), allowNull: false, defaultValue: '' },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('NOW()') },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('NOW()') }
    });
    await queryInterface.addIndex('po_register_entries', ['po_date']);
    await queryInterface.addIndex('po_register_entries', ['order_status']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('po_register_entries');
  }
};
