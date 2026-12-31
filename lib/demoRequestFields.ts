import type { DemoRequestInput } from './demoRequestIntake';
import { INDUSTRY_OPTIONS, INTEREST_OPTIONS, TEAM_SIZE_OPTIONS } from './landingContent';

// The "Request a demo" form's fields, cleaned and checked. Shared by the form's
// own endpoint and the consent step before it, so consent is never recorded for
// a request that would then be refused. Pure.

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Real visitors never see or fill this field. */
export function isHoneypotFilled(body: Record<string, unknown>): boolean {
  return !!str(body.website, 200);
}

export function parseDemoRequest(body: Record<string, unknown>): { contact: DemoRequestInput; errors: Record<string, string> } {
  const name = str(body.name, 120);
  const company = str(body.company, 160);
  const email = str(body.email, 160).toLowerCase();
  const mobile = str(body.mobile, 30).replace(/[^\d+]/g, '');
  const digits = mobile.replace(/\D/g, '').length;
  const errors: Record<string, string> = {};
  if (name.length < 2) errors.name = 'Please enter your name.';
  if (company.length < 2) errors.company = 'Please enter your company.';
  if (!EMAIL_RE.test(email)) errors.email = 'Please enter a valid email.';
  if (digits < 8 || digits > 15) errors.mobile = 'Please enter a valid mobile number.';

  return {
    errors,
    contact: {
      name,
      company,
      mobile,
      email,
      designation: str(body.designation, 120),
      city: str(body.city, 80),
      // Allow-list, never free text: this is a public endpoint, and these three
      // values are stored as structured columns that rules read, so anything not
      // on the list becomes '' rather than being persisted as typed.
      industry: INDUSTRY_OPTIONS.includes(body.industry as string) ? (body.industry as string) : '',
      teamSize: TEAM_SIZE_OPTIONS.includes(body.teamSize as string) ? (body.teamSize as string) : '',
      interests: Array.isArray(body.interests) ? body.interests.filter((i: unknown): i is string => typeof i === 'string' && INTEREST_OPTIONS.includes(i)) : [],
      preferredDate: /^\d{4}-\d{2}-\d{2}$/.test(str(body.preferredDate, 10)) ? str(body.preferredDate, 10) : '',
      message: typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : ''
    }
  };
}
