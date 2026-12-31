'use strict';

// Tenant (organization-scoped) tables created by migrations AFTER
// 20261205100000-create-organizations-and-tenant-columns.js. Old migrations are
// never edited, so later tables are listed here instead. Every table below is
// created WITH organization_id by its own migration.
//
// Runtime scoping does not read this list: lib/tenant/scoping.ts treats every
// model table not in GLOBAL_TABLES as a tenant table (isTenantTable, :31-33).
// tests/unit/tenantTables.test.ts reads both lists so a new model cannot go
// unclassified.

const LATER_TENANT_TABLES = [
  // 20270104100000-chatbot-foundation.js (Sequelize models)
  'chat_conversations', 'chat_messages', 'chat_feedback',
  // 20270104100000-chatbot-foundation.js (raw SQL, no model)
  'chat_usage_daily', 'chat_cost_reservations',
  // 20270105100000-hr-hiring.js (raw SQL, no model)
  'hiring_settings', 'hiring_jobs', 'hiring_connectors', 'hiring_candidates', 'hiring_applications',
  'hiring_analyses', 'hiring_stage_history', 'hiring_notes', 'hiring_interviews', 'hiring_interviewers',
  'hiring_activities', 'hiring_emails',
  // 20270108100000-office-room-assets.js (raw SQL, no model)
  'asset_rooms', 'room_assets',
  // 20270111100000-consent-records.js (raw SQL, no model)
  'consent_states', 'consent_outbox'
];

module.exports = { LATER_TENANT_TABLES };
