'use strict';

/**
 * One JSONB column on app_config for the ai.* settings slice.
 *
 * WHY A COLUMN AND NOT A TABLE. These are ~12 scalars that are read together
 * on every analysis and written only from one admin screen — provider, model,
 * per-provider pricing, the token budget, the retention window, the two
 * approval lists, the band thresholds. app_config is already the home for
 * exactly this kind of single-row configuration, and a table would add a
 * join and a "which row is live" question to answer nothing.
 *
 * WHY JSONB AND NOT TWELVE COLUMNS. app_config is `underscored: false`, so
 * every column here is camelCase and each new one is a migration plus a model
 * edit plus a line in modelRegistration's expectations. This slice will gain
 * fields as the phase proceeds (an eval cadence, a per-department override, a
 * second approved-provider list), and each of those should not be a schema
 * change. The trade is that the shape is validated in TypeScript rather than
 * by the database — which is the same trade quotationTerms,
 * notificationTemplates and partnerCreatorIds already make on this table.
 *
 * DEFAULT '{}' RATHER THAN THE DEFAULTS THEMSELVES. The real defaults live in
 * AI_SETTINGS_DEFAULTS (lib/ai/types.ts) and the store merges the stored
 * object over them. Writing them into the column too would mean two sources
 * of truth that drift the first time one changes, and would bake today's
 * values into every database that has ever run this migration — including the
 * `enabled: false` that must stay false until somebody deliberately turns it
 * on. An empty object reads as "nothing configured", which is exactly right.
 *
 * NOT NULL so the store never has to distinguish "no row" from "null column"
 * from "empty object".
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('app_config', 'aiSettings', {
      type: Sequelize.JSONB,
      allowNull: false,
      defaultValue: {}
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('app_config', 'aiSettings');
  }
};
