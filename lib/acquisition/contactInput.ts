// Contact people on a prospect: normalisation and validation. Pure and
// client-safe — no database, unit-tested.
//
// This is the ONLY channel personal data enters the acquisition module by.
// Company fields still refuse emails and phone numbers (./prospectInput.ts).

/** Two people per company is enough to reach it, and a brake on bulk collection. The database enforces it too. */
export const MAX_CONTACTS_PER_PROSPECT = 2;

export const EMAIL_STATUSES = ['unchecked', 'verified', 'risky', 'guess', 'invalid'] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];

export type ContactSource = 'manual' | 'csv' | 'discovery';

export interface ContactInput {
  name: string;
  designation: string;
  email: string;
  phone: string;
}

const LIMITS = { name: 120, designation: 120, email: 160 } as const;
const LABEL = { name: 'Contact name', designation: 'Designation', email: 'Email' } as const;

/** "+91 98765-43210" -> "+919876543210". '' when it is not a plausible number. */
export function normalisePhone(raw: string): string {
  const s = (raw || '').trim();
  if (!/^\+?[\d\s().-]+$/.test(s)) return '';
  const digits = s.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? `${s.startsWith('+') ? '+' : ''}${digits}` : '';
}

export type ContactValidation = { ok: true; value: ContactInput } | { ok: false; errors: string[] };

export function validateContact(raw: unknown): ContactValidation {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const get = (k: keyof ContactInput) => (typeof o[k] === 'string' ? (o[k] as string).trim().replace(/\s+/g, ' ') : '');
  const rawPhone = get('phone');
  const value: ContactInput = {
    name: get('name'),
    designation: get('designation'),
    email: get('email').toLowerCase(),
    phone: normalisePhone(rawPhone)
  };
  const errors: string[] = [];
  if (!value.name) errors.push('Contact name is required.');
  else if (!/\p{L}/u.test(value.name) || value.name.includes('@')) errors.push('Contact name must be a person’s name.');
  if (!value.email && !rawPhone) errors.push('Enter an email or a phone number for the contact.');
  if (value.email && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value.email)) errors.push('Contact email is not valid.');
  if (rawPhone && !value.phone) errors.push('Contact phone is not valid.');
  for (const k of ['name', 'designation', 'email'] as const) {
    if (value[k].length > LIMITS[k]) errors.push(`${LABEL[k]} is longer than ${LIMITS[k]} characters.`);
  }
  return errors.length ? { ok: false, errors } : { ok: true, value };
}
