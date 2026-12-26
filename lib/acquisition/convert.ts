import type { CreateOrMergeLeadInput } from '../leadStore';

// Prospect -> CRM lead mapping for the EXISTING createOrMergeLead
// (lib/leadStore.ts). Pure, unit-tested.
//
// Verified behaviour of createOrMergeLead that shapes this:
//   - duplicates are found ONLY by normalised mobile or email
//     (findDuplicateLead). With neither, it always creates a new lead — so a
//     mobile or email is REQUIRED here, otherwise "avoid duplicate leads"
//     could not hold.
//   - on a duplicate it MERGES (fills blanks, appends notes) and never
//     rewrites the lead's origin.
// The contact is one saved on the prospect (acquisition_contacts), one from
// Client Master, or typed in at conversion. It goes into the CRM lead, as every
// other lead capture does; converting never writes back to acquisition_contacts.

export interface ConvertInput {
  contactName: string;
  mobile: string;
  email: string;
  designation: string;
}

export function validateConvertInput(raw: unknown): { ok: true; value: ConvertInput } | { ok: false; error: string } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const s = (k: string, max: number) => (typeof o[k] === 'string' ? (o[k] as string).trim().slice(0, max) : '');
  const value: ConvertInput = { contactName: s('contactName', 120), mobile: s('mobile', 20), email: s('email', 160), designation: s('designation', 120) };
  if (!value.contactName) return { ok: false, error: 'Enter the contact person for the CRM lead.' };
  if (!value.mobile && !value.email) return { ok: false, error: 'Enter a mobile number or an email so the CRM can detect an existing lead.' };
  if (value.mobile && !/^\+?[\d\s-]{8,18}$/.test(value.mobile)) return { ok: false, error: 'Mobile number is not valid.' };
  if (value.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)) return { ok: false, error: 'Email is not valid.' };
  return { ok: true, value };
}

export function toLeadInput(
  prospect: { company_name: string; city: string; industry: string; website: string },
  contact: ConvertInput,
  approvedPitch: { version: number; subject: string } | null
): CreateOrMergeLeadInput {
  const notes = [
    'Converted from AI Client Acquisition.',
    prospect.industry && `Industry: ${prospect.industry}`,
    prospect.website && `Website: ${prospect.website}`,
    approvedPitch && `Approved pitch v${approvedPitch.version}: "${approvedPitch.subject}"`
  ]
    .filter(Boolean)
    .join('\n');
  return {
    name: contact.contactName,
    mobile: contact.mobile,
    email: contact.email,
    designation: contact.designation,
    company: prospect.company_name,
    city: prospect.city,
    cardImageUrl: '',
    interests: [],
    subInterests: [],
    followUpActions: [],
    priority: '',
    budget: '',
    notes,
    source: 'manual',
    leadSource: 'other'
  };
}
