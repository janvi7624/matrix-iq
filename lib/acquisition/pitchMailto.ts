// "Open in email": hands an approved pitch to the salesperson's own mail app.
// The app sends nothing. Pure, client-safe.

/** Windows and Outlook cut off or refuse longer mailto links. */
const MAX_HREF = 1900;

/** `complete` false: the text did not fit, so the caller copies it and the person pastes it in. */
export function pitchMailto(email: string, subject: string, body: string): { href: string; complete: boolean } {
  const base = `mailto:${encodeURIComponent(email).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject.replace(/[\r\n]+/g, ' ').trim())}`;
  const full = `${base}&body=${encodeURIComponent(body.replace(/\r?\n/g, '\r\n'))}`;
  return full.length <= MAX_HREF ? { href: full, complete: true } : { href: base, complete: false };
}
