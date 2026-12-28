import { db } from './db';
import { listDepartments } from './departmentStore';
import { isPartnerRoleKey } from './partnerRoles';
import { listActiveInternalEmployees } from './userStore';
import { LEAD_REFERENCE_OPTIONS } from './leadReferenceOptions';
import { SALES_TEAM, TECHNICAL_TEAM } from './teamMembers';
import { configOrgId } from './tenant/configOrg';
import { NANTA_ORG_ID } from './tenant/organizations';
import type { ProjectLeadOption } from './projectLeadOptions';
import type { OrgPicklists } from './orgPicklists';

// NANTA's short lists of named people (project leads, lead references, site
// visit teams) are fixed in code. Every other organization gets its own
// people instead, read here. Server only.

const TECHNICAL_DEPARTMENT = /technical|engineering|robotic|\b(av|ai|r&d|it|iot|cctv)\b|software|network/i;

export async function isNantaOrg(label: string): Promise<boolean> {
  return (await configOrgId(label)) === NANTA_ORG_ID;
}

const LEAD_ROLE_KEYS = ['superadmin', 'admin', 'manager'];

/** Active super admins, admins, managers and department managers of the current organization, by name. Never partner logins. */
export async function listOrgLeadPeople(): Promise<ProjectLeadOption[]> {
  const [rows, departments] = await Promise.all([
    db.User.findAll({
      where: { status: 'active' } as never,
      include: [{ model: db.Role, as: 'role', attributes: ['key'] }],
      attributes: ['id', 'username', 'name', 'partnerId']
    }),
    listDepartments()
  ]);
  const departmentManagers = new Set(departments.flatMap((d) => d.managerIds));
  return rows
    .filter((r) => {
      const role = (r.get('role') as { key?: string } | null)?.key ?? '';
      if (r.get('partnerId') || isPartnerRoleKey(role)) return false;
      return LEAD_ROLE_KEYS.includes(role) || departmentManagers.has(r.get('id') as string);
    })
    .map((r) => ({ id: r.get('id') as string, username: r.get('username') as string, name: (r.get('name') as string) || (r.get('username') as string) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The named people offered in the lead Reference, project Source and site-visit team pickers. */
export async function getOrgPicklists(): Promise<OrgPicklists> {
  if (await isNantaOrg('people picklists')) {
    return { referrers: [...LEAD_REFERENCE_OPTIONS], technicalTeam: [...TECHNICAL_TEAM], salesTeam: [...SALES_TEAM] };
  }
  const [leads, employees] = await Promise.all([listOrgLeadPeople(), listActiveInternalEmployees()]);
  const names = (list: { name: string }[]) => [...new Set(list.map((e) => e.name))];
  const technical = employees.filter((e) => TECHNICAL_DEPARTMENT.test(e.department));
  const sales = employees.filter((e) => /sales/i.test(e.department));
  return {
    referrers: names(leads),
    // Nobody in such a department yet: offer everyone rather than an empty list.
    technicalTeam: names(technical.length ? technical : employees),
    salesTeam: names(sales.length ? sales : employees)
  };
}

/** Whether `name` may be saved as a lead's reference in the current organization. Blank always may. */
export async function isAllowedLeadReference(name: string): Promise<boolean> {
  return name === '' || (await getOrgPicklists()).referrers.includes(name);
}
