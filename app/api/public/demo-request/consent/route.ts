import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { takeRateLimitSlots } from '@/lib/platform/rateLimits';
import { isHoneypotFilled, parseDemoRequest } from '@/lib/demoRequestFields';
import { collectorConfig } from '@/lib/obedien/config';
import { requestIdentityAssertion } from '@/lib/obedien/client';

// PUBLIC (no session) — the step before the "Request a demo" form is sent when
// the Obedien consent form is on the page: checks the fields, then gets the
// short-lived token that lets that form record this visitor's choice. The email
// is only typed, so the token says UNVERIFIED (lib/obedien/client.ts).

const CONSENT_LIMIT = { max: 10, windowMs: 60 * 60 * 1000 };
const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * The origin of the page that is asking. The browser's own Origin header when it
 * is this site, because Obedien treats www and non-www as different; else APP_URL.
 * Obedien refuses any origin that is not on the publishable key's list.
 */
function pageOrigin(request: NextRequest): string {
  const origin = request.headers.get('origin') || '';
  const hosts = [request.headers.get('host'), request.headers.get('x-forwarded-host')];
  try {
    if (hosts.includes(new URL(origin).host)) return origin;
  } catch {
    // No usable Origin header.
  }
  try {
    return new URL(process.env.APP_URL || '').origin;
  } catch {
    return request.nextUrl.origin;
  }
}

export async function POST(request: NextRequest) {
  if (!collectorConfig()) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  // Honeypot: nothing to record; the form's own endpoint pretends success next.
  if (isHoneypotFilled(body)) return NextResponse.json({ assertion: null }, { headers: NO_STORE });

  const ip = getClientIp(request) || 'unknown';
  if (!(await takeRateLimitSlots([`demo-request-consent:${ip}`], CONSENT_LIMIT))) {
    return NextResponse.json({ error: 'Too many requests. Please try again later, or call us.' }, { status: 429 });
  }
  const { contact, errors } = parseDemoRequest(body);
  if (Object.keys(errors).length) return NextResponse.json({ error: 'Please check the highlighted fields.', fields: errors }, { status: 400 });

  const assertion = await requestIdentityAssertion(contact.email, pageOrigin(request));
  if (!assertion) return NextResponse.json({ error: 'The consent service is not available.' }, { status: 502 });
  return NextResponse.json({ assertion }, { headers: NO_STORE });
}
