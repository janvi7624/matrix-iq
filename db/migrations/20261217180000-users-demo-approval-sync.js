'use strict';

// "Sync Manager & Assigned Person Approval" — a per-manager switch on the
// Demo Schedule screen.
//
// A demo normally needs two approvals in sequence: the assigned technical
// person confirms they are available (pending_technical -> pending_manager),
// then their manager approves (pending_manager -> pending_backoffice, or
// ready_for_demo for a virtual demo). With this on, whichever of the two acts
// first completes BOTH steps and the other approval is no longer required.
//
// Stored per user rather than org-wide because each manager runs their own
// team differently — one may want the extra gate, another may not. It lives
// on `users` rather than in app_config for that reason, and because the rule
// "every manager who could approve this demo has it on" is then a single
// query against the approver ids (see lib/demoApprovalSync.ts) instead of a
// join through a settings table.
//
// Defaults to false: every existing demo keeps the two-step flow until a
// manager deliberately turns this on. Idempotent via describeTable.
module.exports = {
  async up(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable('users');
    if (!table.demo_approval_sync) {
      await queryInterface.addColumn('users', 'demo_approval_sync', {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false
      });
    }
  },

  async down(queryInterface) {
    const table = await queryInterface.describeTable('users');
    if (table.demo_approval_sync) await queryInterface.removeColumn('users', 'demo_approval_sync');
  }
};
