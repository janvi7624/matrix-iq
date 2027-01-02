'use strict';

// Application Configuration → Number series: each organization's own prefixes
// for quotations, TMS projects, BOM requests, procurement, partners, support
// tickets, travel requests, job openings, reimbursement sheets and office
// expense vouchers (lib/numberSeries.ts). The Delivery Challan prefix keeps its
// existing dcNumberPrefix column.
//
// '{}' means "nothing changed": every organization keeps the prefixes it uses
// today, because the defaults live in lib/numberSeries.ts.
//
// Additive only: one column. down() drops exactly that column.

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('app_config', 'numberSeries', { type: Sequelize.JSONB, allowNull: false, defaultValue: {} });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('app_config', 'numberSeries');
  }
};
