import { db } from '../db';
import { DOMAIN_DEPARTMENT } from '../domainDepartments';
import type { DomainKey } from '../types';

// Which department does a lead belong to?
//
// THERE IS NO COLUMN. `leads` has no department_id and no department name —
// checked, not assumed. So the answer has to be derived, and the order it is
// derived in changes which leads the pilot can analyse at all.
//
// The order below is INTEREST FIRST, then ownership. That is the opposite of
// the obvious choice, so here is why:
//
//   leads.interests is a MANDATORY picked field on capture (DomainKey[]:
//   av / robotics / ai / si / visitiq), and DOMAIN_DEPARTMENT already maps
//   three of those onto the real departments Robotics, AI and AV. It
//   describes what the lead is ABOUT.
//
//   Ownership describes who is working it — and most leads are captured by
//   Sales reps whose own department is 'Sales'. Deriving from ownership first
//   would mean a robotics enquiry captured by a Sales rep resolves to Sales:
//   it would fail the Robotics pilot gate, and worse, it would be analysed
//   against Sales' knowledge base rather than the robotics specs that answer
//   it. Nearly every real lead would get the wrong knowledge.
//
// So: what the lead is about decides the knowledge and the gate; ownership is
// the fallback for a lead whose interests say nothing useful (si/visitiq
// only, or empty on a legacy row).
//
// Ownership prefers the ASSIGNEE over the creator, because assignment is the
// later and more deliberate act — a manager routing a lead to the Robotics
// rep is expressing exactly the judgement this function is trying to recover.
//
// A Meta Lead Ads import can have NO creator and NO assignee (metaLeadIngest
// lands the lead anyway rather than losing it), which is precisely why
// interests has to come first: that lead has no ownership to read.

/**
 * The department NAME implied by a lead's interests, or '' if none is.
 *
 * Pure, and the part worth testing hardest: it decides the knowledge base.
 * First recognised interest wins — a lead tagged both robotics and av is one
 * lead and gets one pack, and picking the first is at least stable and
 * explainable, where merging two departments' knowledge would silently
 * double the token budget and blur which department owns the answer.
 */
export function departmentNameForInterests(interests: unknown): string {
  if (!Array.isArray(interests)) return '';
  for (const raw of interests) {
    if (typeof raw !== 'string') continue;
    const name = DOMAIN_DEPARTMENT[raw as DomainKey];
    if (name) return name;
  }
  return '';
}

export interface LeadDepartmentSource {
  interests: unknown;
  assigned_to_id: string | null;
  created_by: string | null;
}

async function departmentIdByName(name: string): Promise<string | null> {
  if (!name) return null;
  const row = await db.Department.findOne({ where: { name } as never, attributes: ['id'] });
  return row ? (row.get('id') as string) : null;
}

async function departmentIdOfUser(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const row = await db.User.findByPk(userId, { attributes: ['departmentId'] });
  const value = row?.get('departmentId');
  return typeof value === 'string' && value ? value : null;
}

/**
 * Resolve the department id for the pilot gate and the knowledge pack.
 *
 * Returns null when nothing can be derived, and null means "not enabled" at
 * the gate — which is the right answer. An unowned, uninterested lead belongs
 * to no department, so there is no department whose pilot opt-in could cover
 * it and no knowledge base that is obviously the right one. Guessing would
 * mean analysing a lead against a department that never agreed to it.
 */
export async function resolveLeadDepartmentId(lead: LeadDepartmentSource): Promise<string | null> {
  const byInterest = await departmentIdByName(departmentNameForInterests(lead.interests));
  if (byInterest) return byInterest;

  const byAssignee = await departmentIdOfUser(lead.assigned_to_id);
  if (byAssignee) return byAssignee;

  return departmentIdOfUser(lead.created_by);
}
