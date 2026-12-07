'use strict';

// Multi-organization, Phase 1 slice 2 — business keys become unique PER
// ORGANIZATION (docs/platform-multi-tenancy-design.md §5.7).
//
// Two organizations must each be able to have a user called "admin", a role
// "manager", quotation number "NT/2026/001", a "Sales" department, a monthly
// summary run for 2026-12, and so on. Every unique index below is rebuilt
// with organization_id as its first column. Its other columns, any partial
// WHERE (e.g. "WHERE deleted_at IS NULL") and any expression (COALESCE …) are
// kept exactly: the new definition is the old one read back from pg_indexes
// with organization_id inserted.
//
// Left alone on purpose — unique on a per-row UUID (a user, report, project,
// partner, form, campaign or quotation id), so they can never collide across
// organizations: reimbursement_sheets, sales_targets, attendance_records,
// daily_report_*, tms_project_departments, partner_documents,
// partner_quotation_shares, project_technical_*, festival_campaign_sends,
// product_feedback_responses, payment_holds, ai_runs, lead_ai_assessments,
// general_tasks. Also kept global: leads.meta_lead_id and
// materials.drive_file_id (ids issued by Meta / Google, unique worldwide),
// and festivals.key (festivals is a global table).
//
// Indexes are found by table + the columns they must mention, not by name,
// because several were created inline (`unique: true` on a column) and got
// Postgres-generated names. Idempotent: an index already containing
// organization_id is skipped. quotation_sequences is handled by its own
// migration (20261205110000).

const TARGETS = [
  { table: 'users', columns: ['username'] },
  { table: 'roles', columns: ['key'] },
  { table: 'departments', columns: ['name'] },
  { table: 'module_config', columns: ['key'] },
  { table: 'custom_modules', columns: ['key'] },
  { table: 'products', columns: ['sku'] },
  { table: 'product_categories', columns: ['name'] },
  { table: 'product_catalog_overrides', columns: ['catalog', 'productKey'] },
  { table: 'company_celebration_categories', columns: ['key'] },
  { table: 'quotations', columns: ['quotation_number'] },
  { table: 'delivery_challans', columns: ['dc_number'] },
  { table: 'tms_projects', columns: ['project_code'] },
  { table: 'tms_bom_requests', columns: ['bom_request_code'] },
  { table: 'tms_procurement', columns: ['procurement_code'] },
  { table: 'office_operation_expenses', columns: ['sr_no'] },
  { table: 'office_expense_option_set', columns: ['singleton'] },
  { table: 'back_office_monthly_summary_runs', columns: ['month_key'] },
  { table: 'monthly_summary_runs', columns: ['job_key', 'scope_key', 'month_key'] },
  { table: 'feedback_responses', columns: ['username'] },
  { table: 'partners', columns: ['partner_code'] },
  { table: 'support_tickets', columns: ['ticket_number'] },
  { table: 'support_sla_policies', columns: ['priority'] },
  { table: 'festival_campaigns', columns: ['festival_id'] },
  { table: 'email_unsubscribes', columns: ['email'] },
  { table: 'lead_score_rules', columns: ['key'] },
  { table: 'lead_interactions', columns: ['channel', 'external_id'] }
];

/** Unique, non-primary indexes on `table` whose definition mentions every column. */
async function findIndexes(sequelize, table, columns) {
  const [rows] = await sequelize.query(
    `SELECT i.indexname AS name, i.indexdef AS def, c.conname AS constraint_name
       FROM pg_indexes i
       JOIN pg_class ic ON ic.relname = i.indexname
       JOIN pg_namespace n ON n.oid = ic.relnamespace AND n.nspname = i.schemaname
       JOIN pg_index x ON x.indexrelid = ic.oid
       LEFT JOIN pg_constraint c ON c.conindid = ic.oid
      WHERE i.tablename = :table AND i.schemaname = current_schema()
        AND x.indisunique AND NOT x.indisprimary`,
    { replacements: { table } }
  );
  // The key list sits in the first "(...)" after USING <method>.
  return rows.filter((r) => {
    const keys = keyList(r.def);
    return keys !== null && columns.every((col) => new RegExp(`(^|[\\s,(\"])${col}([\\s,)\"]|$)`).test(keys));
  });
}

/** The text between the parentheses after "USING <method> (". null if not found. */
function keyList(def) {
  const m = def.match(/USING \w+ \(/);
  if (!m) return null;
  let depth = 1;
  let i = m.index + m[0].length;
  const start = i;
  for (; i < def.length && depth > 0; i++) {
    if (def[i] === '(') depth++;
    else if (def[i] === ')') depth--;
  }
  return def.slice(start, i - 1);
}

function withOrgFirst(def) {
  return def.replace(/USING (\w+) \(/, 'USING $1 (organization_id, ');
}

function withoutOrg(def) {
  return def.replace(/USING (\w+) \(organization_id, /, 'USING $1 (');
}

async function tableExists(sequelize, table) {
  const [rows] = await sequelize.query('SELECT to_regclass(:name) IS NOT NULL AS ok', { replacements: { name: table } });
  return !!rows[0]?.ok;
}

async function rebuild(sequelize, idx, newDef, transaction) {
  if (idx.constraint_name) {
    await sequelize.query(`ALTER TABLE ${tableOf(idx.def)} DROP CONSTRAINT "${idx.constraint_name}"`, { transaction });
  } else {
    await sequelize.query(`DROP INDEX "${idx.name}"`, { transaction });
  }
  await sequelize.query(newDef, { transaction });
}

function tableOf(def) {
  return def.match(/ ON (\S+) USING /)[1];
}

module.exports = {
  TARGETS,
  keyList,
  withOrgFirst,
  withoutOrg,

  async up(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      for (const { table, columns } of TARGETS) {
        if (!(await tableExists(sequelize, table))) continue;
        for (const idx of await findIndexes(sequelize, table, columns)) {
          if (/organization_id/.test(keyList(idx.def))) continue;
          await rebuild(sequelize, idx, withOrgFirst(idx.def), transaction);
        }
      }
    });
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      for (const { table, columns } of TARGETS) {
        if (!(await tableExists(sequelize, table))) continue;
        for (const idx of await findIndexes(sequelize, table, columns)) {
          if (!/^organization_id, /.test(keyList(idx.def))) continue;
          // Only safe while one organization exists — two orgs may now share a key.
          await rebuild(sequelize, idx, withoutOrg(idx.def), transaction);
        }
      }
    });
  }
};
