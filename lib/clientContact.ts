/**
 * "At least one way to reach the client" — the rule behind a new Sales
 * project's Phone / Email pair.
 *
 * Neither field is required on its own: plenty of real clients give only a
 * number, plenty give only an address. What is NOT acceptable is a project
 * with no contact route at all, which is what the form allowed before this
 * — the record then names a client nobody can call or write to, and the
 * first follow-up has to go hunting for the detail that should have been
 * captured at intake.
 *
 * `required` on an input cannot express "one of these two", so the check
 * lives here and is called from BOTH the forms and POST /api/projects. The
 * two must agree: a form that blocks what the server allows is merely
 * annoying, but a form that allows what the server rejects shows the
 * employee a bare 400 after they have filled in twenty other fields.
 */

/**
 * A phone field carries a real number. PhoneInput emits '' when the number
 * box is empty and '+91 9876543210' when it is not, so a blank check alone
 * would be enough for the form — but a hand-crafted request can send the
 * dial code on its own ('+91'), which is not a phone number. Counting
 * digits rejects that without guessing at national numbering plans: 6 is
 * below every real subscriber number and above every dial code.
 */
export function hasUsablePhone(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  // Drop a leading +<dial code> before counting, so the country's own digits
  // can never stand in for the subscriber number.
  const digits = raw.replace(/^\+\d{1,4}\s*/, '').replace(/\D/g, '');
  return digits.length >= 6;
}

/**
 * The shape used by the rest of the codebase (lib/platform/team.ts,
 * vendorAssessmentStore, the public demo-request route). Deliberately
 * permissive about what is legal inside an address — the point is to catch
 * 'n/a' and 'will share later', not to adjudicate RFC 5322.
 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function hasUsableEmail(raw: unknown): boolean {
  return typeof raw === 'string' && EMAIL_RE.test(raw.trim());
}

/**
 * null when the pair is acceptable, otherwise the message to show. One
 * wording, so the toast and the API error read identically.
 */
export function clientContactIssue(phone: unknown, email: unknown): string | null {
  if (hasUsablePhone(phone) || hasUsableEmail(email)) return null;
  const phoneGiven = typeof phone === 'string' && phone.trim() !== '';
  const emailGiven = typeof email === 'string' && email.trim() !== '';
  // Someone who typed something and still failed needs to know WHICH entry
  // was rejected, not just that one of the two is required.
  if (phoneGiven && !hasUsablePhone(phone) && !emailGiven) {
    return 'That phone number looks incomplete — enter the full number, or give an email address instead.';
  }
  if (emailGiven && !hasUsableEmail(email) && !phoneGiven) {
    return 'That email address is not valid — correct it, or give a phone number instead.';
  }
  if (phoneGiven || emailGiven) {
    return 'Enter a valid phone number or a valid email address — at least one is required.';
  }
  return 'Phone number or Email is required — enter at least one so the client can be contacted.';
}
