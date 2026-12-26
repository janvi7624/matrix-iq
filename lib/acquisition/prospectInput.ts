// Company-level prospect input: normalisation, validation, duplicate keys and
// CSV parsing. Pure — no database, unit-tested.
//
// The company record holds no personal data (D-51). Contact people live in
// acquisition_contacts and enter only through ./contactInput.ts. Personal
// columns in a CSV are REJECTED, not silently dropped, unless the person
// importing explicitly chose to import contacts.

import { parseCsv } from '../csv';
import { validateContact, type ContactInput } from './contactInput';

export const PROSPECT_STATUSES = ['new', 'researched', 'qualified', 'disqualified', 'matched', 'pitch_approved', 'converted'] as const;
export type ProspectStatus = (typeof PROSPECT_STATUSES)[number];

export const COMPANY_SIZES = ['', '1-10', '11-50', '51-200', '201-1000', '1000+'] as const;

export interface ProspectInput {
  companyName: string;
  website: string;
  industry: string;
  city: string;
  country: string;
  companySize: string;
  notes: string;
}

export interface NormalisedProspect extends ProspectInput {
  companyKey: string;
  websiteDomain: string;
}

const LIMITS: Record<keyof ProspectInput, number> = {
  companyName: 200,
  website: 300,
  industry: 120,
  city: 120,
  country: 120,
  companySize: 40,
  notes: 4000
};

const COMPANY_SUFFIXES = /\b(private|pvt|limited|ltd|llp|llc|inc|incorporated|corp|corporation|co|company|gmbh|plc)\b\.?/g;

/** "Acme Robotics Pvt. Ltd." and "ACME robotics" are the same company for duplicate detection. */
export function companyKey(name: string): string {
  return (name || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(COMPANY_SUFFIXES, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** "https://www.Acme.com/about" -> "acme.com". '' when it is not a plausible host. */
export function websiteDomain(website: string): string {
  const raw = (website || '').trim().toLowerCase();
  if (!raw) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//.test(raw) ? raw : `https://${raw}`;
  try {
    const host = new URL(withScheme).hostname.replace(/^www\./, '');
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : '';
  } catch {
    return '';
  }
}

const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE_RE = /(\+?\d[\d\s-]{8,}\d)/;

/** Free text that goes into AI prompts must not carry a person's contact details. */
export function hasContactDetail(text: string): boolean {
  return EMAIL_RE.test(text) || PHONE_RE.test(text);
}

export function withoutContactDetails(text: string): string {
  return text.replace(new RegExp(EMAIL_RE, 'g'), '[email]').replace(new RegExp(PHONE_RE, 'g'), '[phone]');
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  value?: NormalisedProspect;
}

export function validateProspect(input: Partial<Record<keyof ProspectInput, unknown>>): ValidationResult {
  const errors: string[] = [];
  const get = (k: keyof ProspectInput) => (typeof input[k] === 'string' ? (input[k] as string).trim() : '');
  const value: ProspectInput = {
    companyName: get('companyName'),
    website: get('website'),
    industry: get('industry'),
    city: get('city'),
    country: get('country'),
    companySize: get('companySize'),
    notes: get('notes')
  };
  if (!value.companyName) errors.push('Company name is required.');
  for (const k of Object.keys(LIMITS) as (keyof ProspectInput)[]) {
    if (value[k].length > LIMITS[k]) errors.push(`${k} is longer than ${LIMITS[k]} characters.`);
  }
  if (value.companySize && !(COMPANY_SIZES as readonly string[]).includes(value.companySize)) {
    errors.push(`Company size must be one of ${COMPANY_SIZES.filter(Boolean).join(', ')}.`);
  }
  const domain = websiteDomain(value.website);
  if (value.website && !domain) errors.push('Website is not a valid address.');
  // Personal data belongs in Contacts, where it can be erased — not in free text.
  for (const k of ['companyName', 'industry', 'city', 'country', 'notes'] as (keyof ProspectInput)[]) {
    if (EMAIL_RE.test(value[k])) errors.push(`${k} contains an email address — add the person under Contacts instead.`);
    else if (PHONE_RE.test(value[k])) errors.push(`${k} contains a phone number — add the person under Contacts instead.`);
  }
  const key = companyKey(value.companyName);
  if (value.companyName && !key) errors.push('Company name has no letters or digits.');
  if (errors.length) return { ok: false, errors };
  return { ok: true, errors: [], value: { ...value, companyKey: key, websiteDomain: domain } };
}

// ---------- CSV ----------

const HEADER_ALIASES: Record<string, keyof ProspectInput> = {
  company: 'companyName',
  'company name': 'companyName',
  company_name: 'companyName',
  name: 'companyName',
  organisation: 'companyName',
  organization: 'companyName',
  website: 'website',
  url: 'website',
  domain: 'website',
  industry: 'industry',
  sector: 'industry',
  city: 'city',
  country: 'country',
  size: 'companySize',
  'company size': 'companySize',
  company_size: 'companySize',
  employees: 'companySize',
  notes: 'notes',
  needs: 'notes',
  requirements: 'notes',
  description: 'notes'
};

/** Headers that would bring personal data in. The whole file is refused unless contacts were asked for. */
const PERSONAL_HEADERS = ['email', 'e-mail', 'mail', 'phone', 'mobile', 'whatsapp', 'contact', 'contact name', 'contact person', 'first name', 'last name', 'linkedin', 'designation'];

type ContactColumn = keyof ContactInput | 'firstName' | 'lastName';

/** Personal headers contact mode understands. The rest of PERSONAL_HEADERS (linkedin) has nowhere to go and is still refused. */
const CONTACT_ALIASES: Record<string, ContactColumn> = {
  contact: 'name',
  'contact name': 'name',
  'contact person': 'name',
  'first name': 'firstName',
  'last name': 'lastName',
  designation: 'designation',
  email: 'email',
  'e-mail': 'email',
  mail: 'email',
  phone: 'phone',
  mobile: 'phone',
  whatsapp: 'phone'
};

export const MAX_IMPORT_ROWS = 1000;

export type ImportRowStatus = 'valid' | 'duplicate_in_file' | 'duplicate_existing' | 'invalid';

export interface ImportRowResult {
  line: number; // 1-based line in the file, header = 1
  status: ImportRowStatus;
  reasons: string[];
  value?: NormalisedProspect;
  /** Contact mode only: the person on this row. */
  contact?: ContactInput;
}

export interface ImportPlan {
  fileErrors: string[];
  rows: ImportRowResult[];
  summary: { total: number; valid: number; duplicateInFile: number; duplicateExisting: number; invalid: number; contacts: number };
}

export interface ExistingKeys {
  companyKeys: ReadonlySet<string>;
  domains: ReadonlySet<string>;
}

export function planImport(csvText: string, existing: ExistingKeys, options: { contacts?: boolean } = {}): ImportPlan {
  const fileErrors: string[] = [];
  const table = parseCsv(csvText || '').filter((r) => r.some((c) => c.trim() !== ''));
  const empty = { total: 0, valid: 0, duplicateInFile: 0, duplicateExisting: 0, invalid: 0, contacts: 0 };
  if (table.length < 2) return { fileErrors: ['The file needs a header row and at least one company.'], rows: [], summary: empty };

  const header = table[0].map((h) => h.trim().toLowerCase());
  const personal = header.filter((h) => PERSONAL_HEADERS.includes(h) && !(options.contacts && CONTACT_ALIASES[h]));
  if (personal.length) {
    return {
      fileErrors: [`Columns ${personal.map((p) => `"${p}"`).join(', ')} hold personal contact data. ${options.contacts ? 'Contacts can have a name, designation, email and phone only — remove the other columns and re-upload.' : 'Turn on “Import contact people”, or remove them and re-upload.'}`],
      rows: [],
      summary: empty
    };
  }
  const mapping = header.map((h) => HEADER_ALIASES[h]);
  const contactMapping = header.map((h) => (options.contacts ? CONTACT_ALIASES[h] : undefined));
  if (!mapping.includes('companyName')) fileErrors.push('No company column found (expected a header such as "Company").');
  const dataRows = table.slice(1);
  if (dataRows.length > MAX_IMPORT_ROWS) fileErrors.push(`At most ${MAX_IMPORT_ROWS} rows per import (this file has ${dataRows.length}).`);
  if (fileErrors.length) return { fileErrors, rows: [], summary: empty };

  const seenKeys = new Set<string>();
  const seenDomains = new Set<string>();
  const rows: ImportRowResult[] = dataRows.map((cells, i) => {
    const input: Partial<Record<keyof ProspectInput, string>> = {};
    mapping.forEach((field, col) => {
      if (field && !input[field]) input[field] = (cells[col] ?? '').trim();
    });
    const person: Partial<Record<ContactColumn, string>> = {};
    contactMapping.forEach((field, col) => {
      if (field && !person[field]) person[field] = (cells[col] ?? '').trim();
    });
    const line = i + 2;
    const v = validateProspect(input);
    // A row with no contact cells is a company on its own, which is fine. A
    // half-filled or malformed contact makes the row invalid rather than
    // importing the company and quietly losing the person.
    const hasContact = Object.values(person).some(Boolean);
    const c = hasContact
      ? validateContact({ ...person, name: person.name || [person.firstName, person.lastName].filter(Boolean).join(' ') })
      : null;
    const contactErrors = c && !c.ok ? c.errors : [];
    if (!v.ok || !v.value || contactErrors.length) return { line, status: 'invalid', reasons: [...v.errors, ...contactErrors] };
    const p = v.value;
    const contact = c && c.ok ? c.value : undefined;
    const contactSkipped = contact ? ['Its contact is not imported — add it on the prospect.'] : [];
    if (existing.companyKeys.has(p.companyKey) || (p.websiteDomain && existing.domains.has(p.websiteDomain))) {
      return { line, status: 'duplicate_existing', reasons: ['Already a prospect in this organisation.', ...contactSkipped], value: p };
    }
    if (seenKeys.has(p.companyKey) || (p.websiteDomain && seenDomains.has(p.websiteDomain))) {
      return { line, status: 'duplicate_in_file', reasons: ['Appears earlier in this file.', ...contactSkipped], value: p };
    }
    seenKeys.add(p.companyKey);
    if (p.websiteDomain) seenDomains.add(p.websiteDomain);
    return { line, status: 'valid', reasons: [], value: p, ...(contact ? { contact } : {}) };
  });
  const count = (s: ImportRowStatus) => rows.filter((r) => r.status === s).length;
  return {
    fileErrors: [],
    rows,
    summary: {
      total: rows.length,
      valid: count('valid'),
      duplicateInFile: count('duplicate_in_file'),
      duplicateExisting: count('duplicate_existing'),
      invalid: count('invalid'),
      contacts: rows.filter((r) => r.status === 'valid' && r.contact).length
    }
  };
}
