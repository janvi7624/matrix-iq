'use strict';

// ai_runs.usage_unknown was added (commit e330dd2) by EDITING the original
// 20261114120000-create-ai-sales-agent migration. Any database that had
// already run that migration never got the column — a migration that's
// recorded in SequelizeMeta is never run again — so every read of the AI run
// log failed with 'column "usage_unknown" does not exist'
// (/admin/ai/runs → "Could not load the run log").
//
// Idempotent: adds the column only where it's missing, so it is a no-op on a
// database created after e330dd2.

module.exports = {
  async up(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable('ai_runs');
    if (!table.usage_unknown) {
      await queryInterface.addColumn('ai_runs', 'usage_unknown', {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false
      });
    }
  },

  async down() {
    // Intentionally empty: on a fresh database this column belongs to the
    // create-ai-sales-agent migration, and dropping it here would break that.
  }
};
