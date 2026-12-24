'use strict';

// Project Completion & Handover record captured when a TMS project is closed
// — departments, delivered products, installation date, warranty, handover
// contacts, serial numbers, notes, report files, who submitted it and an edit
// history. One JSONB value, shape owned by lib/tmsProjectCompletion.ts.
// Nullable and additive: every existing project simply has none.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('tms_projects', 'completion_details', { type: Sequelize.JSONB, allowNull: true });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn('tms_projects', 'completion_details');
  }
};
