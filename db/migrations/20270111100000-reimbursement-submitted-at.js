'use strict';

// Reimbursement sheets: record WHEN a sheet was (last) submitted, so Accounts
// and the reimbursement page can show the full trail — submitted, manager
// approved, HR approved, paid. Existing sheets are backfilled from their most
// recent submit entry in audit_logs; sheets with no such entry stay NULL.
//
// Additive only: one nullable column. down() drops exactly that column.

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('reimbursement_sheets', 'submitted_at', { type: Sequelize.DATE, allowNull: true });
    await queryInterface.sequelize.query(`
      UPDATE reimbursement_sheets s
         SET submitted_at = a.at
        FROM (
          SELECT entity_id, MAX(created_at) AS at
            FROM audit_logs
           WHERE entity_type = 'reimbursement_sheet'
             AND action IN ('submit', 'submit_direct_to_hr')
           GROUP BY entity_id
        ) a
       WHERE a.entity_id = s.id AND s.submitted_at IS NULL
    `);
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('reimbursement_sheets', 'submitted_at');
  }
};
