// Company-level prospect input: normalisation, validation, duplicate keys and
// CSV parsing. Pure — no database, unit-tested.
//
// D-51: company-level only. Columns that look like personal contact data are
// REJECTED, not silently dropped, so nobody believes they were imported.

import { parseCsv } from '../csv';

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
  // D-51: no personal contact data in this module.
  for (const k of ['companyName', 'industry', 'city', 'country', 'notes'] as (keyof ProspectInput)[]) {
    if (EMAIL_RE.test(value[k])) errors.push(`${k} contains an email address — personal contact data is not stored here (company-level only).`);
    else if (PHONE_RE.test(value[k])) errors.push(`${k} contains a phone number — personal contact data is not stored here (company-level only).`);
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

/** Headers that would bring personal data in. The whole file is refused (D-51). */
const PERSONAL_HEADERS = ['email', 'e-mail', 'mail', 'phone', 'mobile', 'whatsapp', 'contact', 'contact name', 'contact person', 'first name', 'last name', 'linkedin', 'designation'];

export const MAX_IMPORT_ROWS = 1000;

export type ImportRowStatus = 'valid' | 'duplicate_in_file' | 'duplicate_existing' | 'invalid';

export interface ImportRowResult {
  line: number; // 1-based line in the file, header = 1
  status: ImportRowStatus;
  reasons: string[];
  value?: NormalisedProspect;
}

export interface ImportPlan {
  fileErrors: string[];
  rows: ImportRowResult[];
  summary: { total: number; valid: number; duplicateInFile: number; duplicateExisting: number; invalid: number };
}

export interface ExistingKeys {
  companyKeys: ReadonlySet<string>;
  domains: ReadonlySet<string>;
}

export function planImport(csvText: string, existing: ExistingKeys): ImportPlan {
  const fileErrors: string[] = [];
  const table = parseCsv(csvText || '').filter((r) => r.some((c) => c.trim() !== ''));
  const empty = { total: 0, valid: 0, duplicateInFile: 0, duplicateExisting: 0, invalid: 0 };
  if (table.length < 2) return { fileErrors: ['The file needs a header row and at least one company.'], rows: [], summary: empty };

  const header = table[0].map((h) => h.trim().toLowerCase());
  const personal = header.filter((h) => PERSONAL_HEADERS.includes(h));
  if (personal.length) {
    return {
      fileErrors: [`Columns ${personal.map((p) => `"${p}"`).join(', ')} hold personal contact data. This module is company-level only (legal decision D-51 pending) — remove them and re-upload.`],
      rows: [],
      summary: empty
    };
  }
  const mapping = header.map((h) => HEADER_ALIASES[h]);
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
    const line = i + 2;
    const v = validateProspect(input);
    if (!v.ok || !v.value) return { line, status: 'invalid', reasons: v.errors };
    const p = v.value;
    if (existing.companyKeys.has(p.companyKey) || (p.websiteDomain && existing.domains.has(p.websiteDomain))) {
      return { line, status: 'duplicate_existing', reasons: ['Already a prospect in this organisation.'], value: p };
    }
    if (seenKeys.has(p.companyKey) || (p.websiteDomain && seenDomains.has(p.websiteDomain))) {
      return { line, status: 'duplicate_in_file', reasons: ['Appears earlier in this file.'], value: p };
    }
    seenKeys.add(p.companyKey);
    if (p.websiteDomain) seenDomains.add(p.websiteDomain);
    return { line, status: 'valid', reasons: [], value: p };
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
      invalid: count('invalid')
    }
  };
}
