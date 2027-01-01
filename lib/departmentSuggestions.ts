// Which departments an organization probably needs, and which of the ones it
// has look unused. Pure — no DB — so it is unit tested directly
// (tests/unit/departmentSuggestions.test.ts) and shared by the API route.
//
// Suggestions come from the modules the organization actually has switched
// on: an interior-design company with Interior Design on and TMS off is
// offered Design and Site Execution, never AV or Robotics. Nothing here
// creates or deletes anything — the admin decides on /admin/departments.

/** What a new (non-NANTA) organization starts with: every module that routes by department name needs these. */
export const CORE_DEPARTMENTS = ['Management', 'Sales', 'Accounts', 'HR', 'Administration'] as const;

/**
 * Never offered for removal even when empty: approvals and notifications
 * look these up by name (the HR manager approves reimbursements and leave,
 * Accounts pays, Management sees everything).
 */
const ROUTING_DEPARTMENTS = new Set(['management', 'accounts', 'hr', 'sales']);

interface Rule {
  name: string;
  /** Any of these module keys switched on makes the department relevant. */
  modules: string[];
  reason: string;
}

const RULES: Rule[] = [
  { name: 'Design', modules: ['interior-design', 'interior-catalogue'], reason: 'Interior Design is on — designers prepare layouts and BOQs.' },
  { name: 'Site Execution', modules: ['interior-design', 'site-visits'], reason: 'Site visits and installation work need a team that owns them.' },
  { name: 'Technical', modules: ['tms-projects', 'tms-tasks', 'tms-projects-workspace', 'demo-schedule'], reason: 'Project delivery (TMS) or demos are on — engineers run them.' },
  { name: 'Back Office', modules: ['backoffice', 'po-register'], reason: 'Back Office and PO Register are on — challans, dispatch and orders.' },
  { name: 'Purchase', modules: ['tms-procurement', 'tms-bom-requests', 'vendor-assessment', 'po-register'], reason: 'Procurement, BOM requests or vendor assessment are on.' },
  { name: 'Marketing', modules: ['marketing-requests', 'materials', 'crm-campaigns'], reason: 'Marketing requests, materials or campaigns are on.' },
  { name: 'Customer Support', modules: ['support-tickets'], reason: 'Support tickets are on — someone needs to own them.' },
  { name: 'Partner Management', modules: ['partners', 'partner-analytics'], reason: 'The partner programme is on.' }
];

export interface DepartmentSuggestion {
  name: string;
  reason: string;
}

export interface UnusedDepartment {
  id: string;
  name: string;
  reason: string;
  /** True when a switched-on module could use it — removing it is then less obviously right. */
  needed: boolean;
}

export interface SuggestionInput {
  enabledModules: string[];
  departments: { id: string; name: string; managerIds: string[] }[];
  /** Lower-cased department name → active + inactive users assigned to it. */
  userCounts: Map<string, number>;
}

export function suggestDepartments(input: SuggestionInput): { suggest: DepartmentSuggestion[]; unused: UnusedDepartment[] } {
  const on = new Set(input.enabledModules);
  const have = new Set(input.departments.map((d) => d.name.toLowerCase()));

  const suggest: DepartmentSuggestion[] = [];
  const relevant = new Set<string>(CORE_DEPARTMENTS.map((n) => n.toLowerCase()));
  for (const rule of RULES) {
    if (!rule.modules.some((m) => on.has(m))) continue;
    relevant.add(rule.name.toLowerCase());
    if (!have.has(rule.name.toLowerCase())) suggest.push({ name: rule.name, reason: rule.reason });
  }
  const missingCore = CORE_DEPARTMENTS.filter((core) => !have.has(core.toLowerCase()))
    .map((name) => ({ name, reason: 'A core department — approvals and reports route through it.' }));
  suggest.unshift(...missingCore);

  // Unused = nobody assigned and no manager. Only those are offered for
  // removal, because deleting a department with users is refused anyway
  // (deleteDepartment) and one with a manager is clearly in use.
  const unused: UnusedDepartment[] = [];
  for (const d of input.departments) {
    const key = d.name.toLowerCase();
    if (ROUTING_DEPARTMENTS.has(key)) continue;
    if ((input.userCounts.get(key) ?? 0) > 0 || d.managerIds.length > 0) continue;
    unused.push({
      id: d.id,
      name: d.name,
      needed: relevant.has(key),
      reason: relevant.has(key) ? 'No one is assigned to it yet.' : 'No one is assigned, and none of your switched-on modules needs it.'
    });
  }
  // Departments no module needs come first — those are the likeliest to remove.
  unused.sort((a, b) => Number(a.needed) - Number(b.needed));
  return { suggest, unused };
}
