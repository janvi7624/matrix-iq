'use strict';

/**
 * Leads: structured answers from the public "Request a demo" form.
 *
 * The form already collected team size and module interests, but
 * lib/demoRequestIntake.ts folded them into `notes` as prose, so nothing
 * could filter or route on them. These three columns make them queryable,
 * which is what assignment rules and lead scoring need.
 *
 * web_interests is JSONB holding MatrixIQ MODULE names (see
 * lib/landingContent.ts INTEREST_OPTIONS). It is deliberately separate from
 * leads.interests, which is DomainKey ('av' | 'robotics' | ...) and describes
 * what Nanta Tech sells — writing module names into that column would corrupt
 * the interest filter in lib/leadStore.ts.
 *
 * Additive and backfill-free: every existing row takes the default, so a lead
 * captured before this migration reads as '' / [] rather than null. Idempotent
 * via describeTable, matching the house style.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable('leads');

    if (!table.web_industry) {
      await queryInterface.addColumn('leads', 'web_industry', {
        type: Sequelize.STRING(80),
        allowNull: false,
        defaultValue: ''
      });
    }

    if (!table.web_team_size) {
      await queryInterface.addColumn('leads', 'web_team_size', {
        type: Sequelize.STRING(40),
        allowNull: false,
        defaultValue: ''
      });
    }

    if (!table.web_interests) {
      await queryInterface.addColumn('leads', 'web_interests', {
        type: Sequelize.JSONB,
        allowNull: false,
        defaultValue: []
      });
    }

    // Industry is the column routing rules will filter on first, and a
    // partial index keeps it off the vast majority of rows, which are ''.
    await queryInterface.sequelize.query(
      "CREATE INDEX IF NOT EXISTS leads_web_industry_idx ON leads (web_industry) WHERE web_industry <> ''"
    );
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP INDEX IF EXISTS leads_web_industry_idx');
    const table = await queryInterface.describeTable('leads');
    if (table.web_interests) await queryInterface.removeColumn('leads', 'web_interests');
    if (table.web_team_size) await queryInterface.removeColumn('leads', 'web_team_size');
    if (table.web_industry) await queryInterface.removeColumn('leads', 'web_industry');
  }
};
