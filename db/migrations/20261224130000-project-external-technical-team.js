'use strict';

// External technical team on a Sales project (name, company, number, email)
// — see lib/externalTechnicalTeam.ts. Additive; existing projects get [].
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('projects', 'external_technical_team', { type: Sequelize.JSONB, allowNull: false, defaultValue: [] });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn('projects', 'external_technical_team');
  }
};
