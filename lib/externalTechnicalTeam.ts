// External technical team on a Sales project — when the work is done by an
// outside team instead of an internal technical person. Free-text contact
// (name, company, number, email), stored on projects.external_technical_team
// (JSONB array). Counts as a technical owner for Close as Won, but creates no
// TMS project: only internal technical people are handed over to TMS (and so
// show up in My Sold Projects once the deal is won — lib/tmsHandoff.ts).
//
// Pure / dependency-free so client components can import it directly.
export interface ExternalTechContact {
  name: string;
  company: string;
  phone: string;
  email: string;
}

export const EMPTY_EXTERNAL: ExternalTechContact = { name: '', company: '', phone: '', email: '' };
const MAX = 10;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function externalContactError(c: ExternalTechContact): string | null {
  if (!c.name.trim()) return 'Enter the external contact name.';
  if (!c.company.trim()) return 'Enter the external company.';
  const digits = c.phone.replace(/\D/g, '');
  if (!c.phone.trim()) return 'Enter the contact number.';
  if (!/^\+?[0-9\s-]+$/.test(c.phone.trim()) || digits.length < 8 || digits.length > 15) return 'Enter a valid contact number (8–15 digits).';
  if (c.email.trim() && !EMAIL.test(c.email.trim())) return 'Enter a valid email address.';
  return null;
}

export function parseExternalTeam(value: unknown): { ok: true; value: ExternalTechContact[] } | { ok: false; error: string } {
  if (!Array.isArray(value)) return { ok: false, error: 'externalTechnicalTeam must be a list.' };
  const out: ExternalTechContact[] = [];
  for (const raw of value.slice(0, MAX)) {
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const c = { name: str(o.name, 120), company: str(o.company, 160), phone: str(o.phone, 25), email: str(o.email, 160) };
    const err = externalContactError(c);
    if (err) return { ok: false, error: err };
    out.push(c);
  }
  return { ok: true, value: out };
}

export function hasExternalTeam(v: unknown): boolean {
  return Array.isArray(v) && v.length > 0;
}
