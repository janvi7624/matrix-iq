'use strict';

// "Kind of collateral" on a Marketing Request becomes multi-select (e.g. a
// Brochure AND a Social Media Post in one request).
//
// request_type is a Postgres ENUM and can hold only one value, so the full
// selection lives in a new JSONB list, request_types. request_type stays and
// keeps the FIRST selected kind, so older reports / partner views that read
// the single value keep working. Existing rows are backfilled with their one
// type, so every request has a non-empty list after this runs.

module.exports = {
  async up(queryInterface, Sequelize) {
    const tableDesc = await queryInterface.describeTable('marketing_requests');
    if (!tableDesc.request_types) {
      await queryInterface.addColumn('marketing_requests', 'request_types', {
        type: Sequelize.JSONB,
        allowNull: false,
        defaultValue: []
      });
    }
    await queryInterface.sequelize.query(
      `UPDATE marketing_requests
          SET request_types = jsonb_build_array(COALESCE(request_type::text, 'other'))
        WHERE request_types = '[]'::jsonb`
    );
  },

  async down(queryInterface) {
    const tableDesc = await queryInterface.describeTable('marketing_requests');
    if (tableDesc.request_types) {
      await queryInterface.removeColumn('marketing_requests', 'request_types');
    }
  }
};
