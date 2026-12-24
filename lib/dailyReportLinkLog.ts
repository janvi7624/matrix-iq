import { QueryTypes } from 'sequelize';
import { sequelize } from './db';
import { sqlOrgId } from './tenant/scoping';

export interface LinkedDailyEntry {
  entry_id: string;
  report_id: string;
  report_date: string;
  submission_status: string;
  template_key: string;
  employee_name: string | null;
  data: Record<string, unknown>;
}

// The id fields a daily-report entry is linked through
// (lib/dailyReportTemplates.ts WORK_LINK_ID_FIELD, plus GEM's / AI's own
// sales_project_id). Whitelisted: the key is interpolated into the SQL.
//
// linked_tms_project_id is deliberately NOT here any more. TMS work is
// logged against the TASK now, and a task's panel reads both link fields
// itself (app/api/tms/tasks/[id]/daily-reports/route.ts) rather than going
// through this helper. Old entries still carry the column; nothing reads it.
const LINK_FIELDS = new Set(['sales_project_id', 'marketing_request_id']);

/** Daily-report entries linked to one record, newest first — a record page's "Daily Reports" log. */
export async function listLinkedDailyEntries(field: string, id: string): Promise<LinkedDailyEntry[]> {
  if (!LINK_FIELDS.has(field)) throw new Error(`Unknown daily-report link field: ${field}`);
  // Raw SQL never passes through the tenant hooks: without this filter a
  // record id from one organization listed another organization's entries.
  const orgId = await sqlOrgId('daily-report link log');
  return sequelize.query<LinkedDailyEntry>(
    `SELECT e.id AS entry_id, r.id AS report_id, r.report_date, r.submission_status, r.template_key, u.name AS employee_name, e.data
       FROM daily_report_entries e
       JOIN daily_reports r ON r.id = e.report_id
       LEFT JOIN users u ON u.id = r.employee_id AND u.organization_id = r.organization_id
      WHERE e.data->>'${field}' = :id
        AND e.organization_id = :orgId
        AND r.organization_id = :orgId
     UNION ALL
     -- One-report-a-day templates (AV) link the whole report, in its payload.
     SELECT r.id AS entry_id, r.id AS report_id, r.report_date, r.submission_status, r.template_key, u.name AS employee_name,
            r.payload AS data
       FROM daily_reports r
       LEFT JOIN users u ON u.id = r.employee_id AND u.organization_id = r.organization_id
      WHERE r.payload->>'${field}' = :id
        AND r.organization_id = :orgId
      ORDER BY report_date DESC
      LIMIT 500`,
    { replacements: { id, orgId }, type: QueryTypes.SELECT }
  );
}
