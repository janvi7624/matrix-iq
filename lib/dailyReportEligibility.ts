import { QueryTypes } from 'sequelize';
import { sequelize } from './db';
import { sqlOrgId } from './tenant/scoping';
import { listTemplateAssignments } from './dailyReportTemplateStore';
import { getDailyReportConfig } from './dailyReportConfigStore';
import { DailyReportTemplateKey } from './dailyReportTemplates';
import { addDays, istClock, istDate } from './dailyReportTime';

// Who owes a daily report, and who deliberately does not.
//
// This is the single answer the employee page, the manager dashboard, the
// scheduler and analytics all use. It has to be one function: if the
// "expected" set the scheduler warns against were ever a different set from
// the one the dashboard counts, the compliance percentage and the warning
// ledger would disagree, and the warning ledger is the one that emails
// people.
//
// Three exclusions, each for a stated reason:
//   1. Inactive accounts. status != 'active' means they have left or are
//      suspended (see UserStatus in lib/types.ts) — nothing is expected and
//      nothing is warned.
//   2. Departments whose template is 'not_configured'. Accounts ships this
//      way pending an approved format, and Administration / Back Office
//      until an admin assigns one. The brief is explicit that these staff
//      must be excluded from reminders and warnings, not merely shown an
//      empty form.
//   3. Accounts with no department at all — notably superadmin accounts,
//      which carry no department (see the comment on ACCOUNTS_MODULE_ROLES
//      in lib/moduleConfigStore.ts). There is no format to file.
//   4. Anyone on the excused list (daily_report_config.exempt_employee_ids):
//      admin and super-admin accounts, test logins, and anyone else an admin
//      has decided does not do daily activity reporting. Exclusions 1-3 are
//      structural; this one is a deliberate human decision, which is why it
//      is an explicit, visible list rather than a role rule that would
//      silently excuse every future admin as well.

export interface EligibleEmployee {
  id: string;
  username: string;
  name: string;
  email: string;
  departmentId: string;
  departmentName: string;
  templateKey: DailyReportTemplateKey;
  /** DATEONLY 'YYYY-MM-DD', or '' — see the dateOfJoining note below. */
  dateOfJoining: string;
  /**
   * 'YYYY-MM-DD' the account was created — the fallback start date when
   * dateOfJoining is blank. Nobody can file a report before they have a
   * login, so this is always a safe floor, and unlike dateOfJoining it can
   * never be missing. See employeeOwesDate.
   */
  accountCreatedOn: string;
}

/**
 * The first date an account could realistically have filed a report.
 *
 * Two corrections over the raw timestamp, both found from real data:
 *
 *   * IST, not UTC. An account created at 19:00 UTC was created the NEXT day
 *     in Asia/Kolkata, and slicing the ISO string would bill it for a day it
 *     did not exist in the only timezone this module reasons in.
 *   * If the account was created after that day's submission deadline, it
 *     starts the following working day. Being warned for a deadline that had
 *     already passed when the login was created is not non-compliance, there
 *     was no opportunity at all. (Two accounts created at 17:28 and 17:30 IST
 *     against an 11:30 deadline are what prompted this.)
 *
 * Returns '' when the timestamp is missing, which employeeOwesDate reads as
 * "no floor known".
 */
export function effectiveStartFromAccount(createdAt: string | Date | null, deadlineTime: string): string {
  if (!createdAt) return '';
  const instant = createdAt instanceof Date ? createdAt : new Date(createdAt);
  if (Number.isNaN(instant.getTime())) return '';
  const createdDate = istDate(instant);
  // String compare is safe and intended: both are zero-padded 'HH:MM'.
  return istClock(instant) > deadlineTime ? addDays(createdDate, 1) : createdDate;
}

interface EmployeeRow {
  id: string;
  username: string;
  name: string | null;
  email: string | null;
  department_id: string | null;
  date_of_joining: string | null;
  account_created_on: string | null;
}

/**
 * Every active employee in a department whose template is configured.
 *
 * `departmentIds` narrows it to a manager's own scope; omitted means every
 * eligible employee (the scheduler, and an org-wide viewer).
 *
 * `extraUserIds` adds named individuals from OUTSIDE those departments — the
 * people who report to the viewer personally (DailyReportScope.manageUserIds).
 * They still have to owe a report: somebody whose own department has no
 * configured template is dropped, exactly as they would be if their manager
 * reached them by department.
 */
export async function listEligibleEmployees(departmentIds?: string[], extraUserIds?: string[]): Promise<EligibleEmployee[]> {
  const [assignments, config] = await Promise.all([listTemplateAssignments(), getDailyReportConfig()]);
  const excused = new Set(config.exempt_employee_ids);
  const configured = assignments.filter((a) => a.status === 'active' && a.templateKey !== 'not_configured');
  if (!configured.length) return [];

  const allowed = departmentIds && departmentIds.length ? configured.filter((a) => departmentIds.includes(a.departmentId)) : configured;
  const extraIds = extraUserIds ?? [];
  if (!allowed.length && !extraIds.length) return [];

  // Keyed on every CONFIGURED department, not just the allowed ones: an extra
  // user reached by id can be in a department this viewer does not manage, and
  // their template still has to be found. The department filter below is what
  // keeps the scope narrow; this map is only the lookup.
  const byId = new Map(configured.map((a) => [a.departmentId, a]));
  const allowedDepartmentIds = allowed.map((a) => a.departmentId);
  const orgId = await sqlOrgId('daily report eligible employees');

  // Raw SQL rather than db.User.findAll because the users table is
  // `underscored: false` for most columns but the migration-added
  // departmentId/dateOfJoining are mixed-case in the model and snake_case in
  // the database; one explicit projection is clearer than fighting that, and
  // this is the query the scheduler runs once per sweep.
  const rows = await sequelize.query<EmployeeRow>(
    `SELECT u.id, u.username, u.name, u.email, u."departmentId" AS department_id, u."dateOfJoining" AS date_of_joining,
            u."createdAt" AS account_created_on
       FROM users u
      WHERE u.organization_id = $orgId
        AND u."deletedAt" IS NULL
        AND u.status = 'active'
        AND (u."departmentId" = ANY($departmentIds) OR u.id = ANY($extraUserIds))
      ORDER BY u.name NULLS LAST, u.username`,
    { bind: { orgId, departmentIds: allowedDepartmentIds, extraUserIds: extraIds }, type: QueryTypes.SELECT }
  );

  // Filtered here, at the single source of "who owes a report", so the
  // employee page, the manager dashboard, the scheduler and analytics all
  // agree. Excusing someone in only one of those would leave them nagged by
  // the scheduler while invisible on the dashboard.
  // byId.has(...) drops anyone — an extra user, in practice — whose own
  // department has no configured template, since they owe no report at all.
  return rows.filter((row) => !excused.has(row.id) && byId.has(row.department_id as string)).map((row) => {
    const assignment = byId.get(row.department_id as string);
    return {
      id: row.id,
      username: row.username,
      name: row.name || row.username,
      email: row.email || '',
      departmentId: row.department_id as string,
      departmentName: assignment?.departmentName ?? '',
      templateKey: (assignment?.templateKey ?? 'not_configured') as DailyReportTemplateKey,
      dateOfJoining: row.date_of_joining ? String(row.date_of_joining).slice(0, 10) : '',
      accountCreatedOn: effectiveStartFromAccount(row.account_created_on, config.deadline_time)
    };
  });
}

/**
 * Whether a specific reporting date is in scope for one employee.
 *
 * Only ever narrower than listEligibleEmployees, never wider. The
 * joining-date check is the reason this exists separately: without it, the
 * first sweep after launch would warn a new joiner for every working day
 * before their start date, which is both wrong and the kind of thing that
 * destroys trust in a compliance tool on day one.
 */
export function employeeOwesDate(employee: EligibleEmployee, reportDate: string): boolean {
  // The start date this person can first owe a report for. dateOfJoining is
  // the real answer when HR has filled it in, but it is nullable and in
  // practice often blank on a freshly created account — so a missing one used
  // to mean "owes every date since the module launched".
  //
  // That fail-OPEN default is what warned two accounts created on 2026-11-12
  // for missing 2026-11-05, a week before they had a login at all. Falling
  // back to the account's creation date fixes it at the root and needs no HR
  // data to be complete: nobody can file a report before their account
  // exists, so it is always a safe floor, and it is never null.
  //
  // Deliberately NOT "owes nothing when the joining date is blank" — that
  // would silently excuse the 12 active accounts currently missing one, and a
  // compliance tool that quietly stops counting is worse than one that counts
  // from slightly the wrong day.
  const startDate = employee.dateOfJoining || employee.accountCreatedOn;
  if (!startDate) return true;
  return reportDate >= startDate;
}

/** The subject list a sweep plans against: every eligible employee × date. */
export function expandSubjects(employees: EligibleEmployee[], reportDates: string[]): { employeeId: string; reportDate: string }[] {
  const subjects: { employeeId: string; reportDate: string }[] = [];
  for (const employee of employees) {
    for (const reportDate of reportDates) {
      if (!employeeOwesDate(employee, reportDate)) continue;
      subjects.push({ employeeId: employee.id, reportDate });
    }
  }
  return subjects;
}
