'use strict';

/**
 * Customer Response: an "Other" response type with its own free-text answer.
 * Idempotent: ADD VALUE IF NOT EXISTS + a describeTable-guarded column.
 * Postgres cannot drop an enum value, so down() only removes the column.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.query('ALTER TYPE "enum_customer_responses_response_type" ADD VALUE IF NOT EXISTS \'other\';');
    const table = await queryInterface.describeTable('customer_responses');
    if (!table.response_other) {
      await queryInterface.addColumn('customer_responses', 'response_other', { type: Sequelize.TEXT, allowNull: false, defaultValue: '' });
    }
  },

  async down(queryInterface) {
    const table = await queryInterface.describeTable('customer_responses');
    if (table.response_other) await queryInterface.removeColumn('customer_responses', 'response_other');
  }
};
