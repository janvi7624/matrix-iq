// NANTA's fixed list for Lead.reference (other organizations: their own
// people, lib/orgPeople.ts) — who personally referred this lead, when it
// was one of these three rather than a cold capture. Same idea as
// lib/projectSourceOptions.ts's named individuals (the same three people, for
// the same reason: they personally refer business), kept as its own short
// list rather than reusing that one — Lead and Project are different records
// with different "who gets listed here" questions, and a list that happens to
// match today is not a reason to couple them.
//
// Optional: most leads have no particular internal reference, so '' (no
// selection) is always valid and is not included in this list.
export const LEAD_REFERENCE_OPTIONS = ['Mayank Jani', 'Manoj Menon', 'Pankaj Sharma'] as const;

/** A person's name, or ''. Checked on the server by isAllowedLeadReference (lib/orgPeople.ts). */
export type LeadReference = string;
