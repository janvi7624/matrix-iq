'use strict';

// Project Lead / Mentor approval. A manually-created Sales project starts
// 'pending' and must be approved by its Project Lead / Mentor before it can be
// closed (won / lost / on hold). NULL / '' = no approval needed (every project
// created before this, and lead-automation projects) — nothing existing changes.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('projects', 'mentor_approval_status', { type: Sequelize.STRING(20), allowNull: true });
    await queryInterface.addColumn('projects', 'mentor_approved_at', { type: Sequelize.DATE, allowNull: true });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn('projects', 'mentor_approved_at');
    await queryInterface.removeColumn('projects', 'mentor_approval_status');
  }
};
