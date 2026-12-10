'use strict';

/**
 * Vendor payment tracking on tms_procurement — so Accounts can pay an
 * approved procurement purchase from Accounts → Payments and the record
 * shows whether (and how) it was paid. Idempotent: each column is
 * describeTable-guarded. payment_status is a plain string
 * ('unpaid' | 'paid'), not an enum, so down() is a clean column drop.
 */
const COLUMNS = (Sequelize) => ({
  payment_status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'unpaid' },
  paid_amount: { type: Sequelize.DECIMAL(14, 2), allowNull: true },
  payment_date: { type: Sequelize.DATEONLY, allowNull: true },
  payment_method: { type: Sequelize.STRING(40), allowNull: true },
  payment_reference: { type: Sequelize.STRING, allowNull: true },
  payment_proofs: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
  payment_marked_by: { type: Sequelize.UUID, allowNull: true }
});

module.exports = {
  async up(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable('tms_procurement');
    for (const [name, def] of Object.entries(COLUMNS(Sequelize))) {
      if (!table[name]) await queryInterface.addColumn('tms_procurement', name, def);
    }
  },

  async down(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable('tms_procurement');
    for (const name of Object.keys(COLUMNS(Sequelize))) {
      if (table[name]) await queryInterface.removeColumn('tms_procurement', name);
    }
  }
};
