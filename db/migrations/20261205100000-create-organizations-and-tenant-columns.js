'use strict';

// Multi-organization foundation, Phase 1 slice 1 — see
// docs/platform-multi-tenancy-design.md §5 and §10.
//
//  1. `organizations` (global): one row per customer company. NANTA is
//     inserted as organization #1 with a FIXED id (NANTA_ORG_ID below, also in
//     lib/tenant/organizations.ts) so code and data can refer to it.
//  2. Every tenant-owned table gets `organization_id uuid NOT NULL DEFAULT
//     <NANTA> REFERENCES organizations(id)` plus an index. A constant default
//     means Postgres adds the column without rewriting the table, every
//     existing row becomes NANTA's, and any insert that doesn't set the column
//     yet still lands in NANTA — so this migration changes no behaviour.
//     The default is dropped in a later slice, once every create path sets
//     the column explicitly (enforce mode).
//
// Tables are skipped when they don't exist (some raw-SQL tables are created
// on first use), so the migration is safe on every environment.

const NANTA_ORG_ID = '00000000-0000-4000-8000-000000000001';

// Global tables (NOT scoped): platform data, the migrations ledger, and the
// shared festival calendar. Everything else is tenant data.
const GLOBAL_TABLES = ['organizations', 'SequelizeMeta', 'festivals'];

// Every tenant-owned table: all Sequelize model tables plus the raw-SQL ones.
// tests/unit/tenantTables.test.ts checks this list against db/models.
const TENANT_TABLES = [
  'ai_runs', 'app_config', 'attachments', 'attendance_records', 'audit_logs',
  'back_office_monthly_summary_runs', 'company_celebrations', 'company_celebration_categories',
  'custom_modules', 'custom_module_fields', 'custom_module_records', 'customer_responses',
  'daily_reports', 'daily_report_config', 'daily_report_edit_requests', 'daily_report_entries',
  'daily_report_escalations', 'daily_report_leave_claims', 'daily_report_notification_events',
  'daily_report_revisions', 'daily_report_scheduler_runs', 'daily_report_templates', 'daily_report_warnings',
  'delivery_challans', 'delivery_challan_items', 'demo_product_lines', 'demo_schedule', 'departments',
  'email_unsubscribes', 'feedback_responses', 'festival_campaigns', 'festival_campaign_sends',
  'general_tasks', 'general_task_deadline_changes', 'general_task_updates', 'installations',
  'knowledge_entries', 'leads', 'lead_ai_assessments', 'lead_interactions', 'lead_score_rules',
  'leave_requests', 'login_history', 'manual_clients', 'marketing_requests', 'marketing_request_comments',
  'materials', 'material_access_logs', 'material_folders', 'meta_integration_configs', 'meta_webhook_events',
  'module_config', 'monthly_summary_runs', 'negotiations', 'notifications', 'office_expense_option_set',
  'office_operation_expenses', 'partners', 'partner_documents', 'partner_quotation_requests',
  'partner_quotation_shares', 'payment_holds', 'products', 'product_catalog_overrides', 'product_categories',
  'product_feedback_forms', 'product_feedback_responses', 'product_manager_notes', 'product_pricing',
  'projects', 'project_deadline_extensions', 'project_handover_requests', 'project_notes',
  'project_technical_assignments', 'project_technical_requests', 'project_timeline_events',
  'purchase_orders', 'quotations', 'quotation_follow_ups', 'quotation_products', 'reimbursements',
  'reimbursement_deadline_extensions', 'reimbursement_sheets', 'roles', 'sales_targets', 'site_visits',
  'site_visit_updates', 'support_sla_policies', 'support_tickets', 'support_ticket_comments',
  'support_ticket_status_history', 'tms_bom_requests', 'tms_procurement', 'tms_projects',
  'tms_project_deadline_extensions', 'tms_project_departments', 'tms_project_phases', 'tms_tasks',
  'tms_task_deadline_extensions', 'tms_task_updates', 'travel_schedule', 'users',
  // Chatbot (migration 20270102100000 creates these WITH organization_id;
  // listed here so the tenant classification test and scoping see them).
  'chat_conversations', 'chat_messages', 'chat_feedback',
  // Raw-SQL tables (no Sequelize model).
  'po_register_entries', 'vendor_assessments', 'employee_appreciations', 'file_objects',
  'hr_recurring_task_templates', 'hr_task_categories', 'quotation_sequences', 'user_quick_actions',
  'chat_usage_daily', 'chat_cost_reservations'
];

async function tableExists(queryInterface, table) {
  const [rows] = await queryInterface.sequelize.query('SELECT to_regclass(:name) IS NOT NULL AS ok', { replacements: { name: table } });
  return !!rows[0]?.ok;
}

module.exports = {
  NANTA_ORG_ID,
  GLOBAL_TABLES,
  TENANT_TABLES,

  async up(queryInterface) {
    const q = (sql, replacements) => queryInterface.sequelize.query(sql, { replacements });

    await q(`CREATE TABLE IF NOT EXISTS organizations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      slug varchar(63) NOT NULL UNIQUE,
      name varchar(255) NOT NULL,
      legal_name varchar(255) NOT NULL DEFAULT '',
      status varchar(20) NOT NULL DEFAULT 'active',
      custom_domain varchar(255) UNIQUE,
      trial_ends_at timestamptz,
      profile jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      CONSTRAINT organizations_status_check CHECK (status IN ('trial','active','past_due','suspended','cancelled','deleted'))
    )`);

    await q(
      `INSERT INTO organizations (id, slug, name, legal_name, status, profile)
       VALUES (:id, 'nanta', 'NANTA', 'NANTA TECH LIMITED', 'active', '{}'::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      { id: NANTA_ORG_ID }
    );

    for (const table of TENANT_TABLES) {
      if (!(await tableExists(queryInterface, table))) continue;
      await q(
        `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS organization_id uuid NOT NULL DEFAULT '${NANTA_ORG_ID}'
           REFERENCES organizations(id) ON UPDATE CASCADE ON DELETE RESTRICT`
      );
      await q(`CREATE INDEX IF NOT EXISTS "${table}_organization_id_idx" ON "${table}" (organization_id)`);
    }
  },

  async down(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    for (const table of TENANT_TABLES) {
      if (!(await tableExists(queryInterface, table))) continue;
      await q(`DROP INDEX IF EXISTS "${table}_organization_id_idx"`);
      await q(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS organization_id`);
    }
    await q('DROP TABLE IF EXISTS organizations');
  }
};
