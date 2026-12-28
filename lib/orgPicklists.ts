/** Named people offered in pickers — GET /api/users/picklists (lib/orgPeople.ts). Client-safe. */
export interface OrgPicklists {
  /** Who can be named as a lead's reference or a project's source. */
  referrers: string[];
  /** Site visit "team involved" lists. */
  technicalTeam: string[];
  salesTeam: string[];
}

/** Picker options, keeping an already saved name that is no longer on the list. */
export function withCurrent(options: string[], current: string): string[] {
  return current && !options.includes(current) ? [...options, current] : options;
}
