import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { takeRateLimitSlots } from '@/lib/platform/rateLimits';
import { isHoneypotFilled, parseDemoRequest } from '@/lib/demoRequestFields';
import { ingestDemoRequest } from '@/lib/demoRequestIntake';
import { parseQuoteRequest, summarizeQuoteRequest } from '@/lib/quoteRequest';
import { ingestQuoteRequest } from '@/lib/quoteRequestIntake';
import { CONTACT_CONSENT_TEXT } from '@/lib/landingContent';
import { recordConsentGiven } from '@/lib/obedien/reports';

// PUBLIC (no session) — the website's "Request a demo" form. Guarded by a
// honeypot field, a per-IP rate limit and strict field validation. The reply
// is the same whether the lead was new or merged, so it reveals nothing about
// who is already a customer.

// 5 per IP per hour, counted in lib/platform/rateLimits.ts (shared by every
// app instance and kept across restarts, docs/enterprise-saas-audit.md §20).
const DEMO_REQUEST_LIMIT = { max: 5, windowMs: 60 * 60 * 1000 };

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  // Honeypot: pretend success.
  if (isHoneypotFilled(body)) return NextResponse.json({ ok: true });

  const ip = getClientIp(request) || 'unknown';
  if (!(await takeRateLimitSlots([`demo-request:${ip}`], DEMO_REQUEST_LIMIT))) {
    return NextResponse.json({ error: 'Too many requests. Please try again later, or call us.' }, { status: 429 });
  }

  const { contact, errors } = parseDemoRequest(body);
  if (body.consent !== true) errors.consent = 'Please agree to be contacted.';
  if (Object.keys(errors).length) return NextResponse.json({ error: 'Please check the highlighted fields.', fields: errors }, { status: 400 });

  try {
    // From /pricing "Request a quotation": keys and numbers only, priced here.
    // A quotation request goes to the Platform (Plans → Quotation requests),
    // its own row every time — not a lead in any organization. If the choice
    // can't be priced (plan no longer offered), it is handled as a demo request.
    const selection = parseQuoteRequest(body.quote);
    const summary = selection
      ? await summarizeQuoteRequest(selection).catch((error) => {
          console.warn('[demo-request] quotation details skipped:', error instanceof Error ? error.message : error);
          return null;
        })
      : null;
    if (selection && summary) await ingestQuoteRequest({ ...contact, selection, summary, ip });
    else await ingestDemoRequest(contact, ip);
    // The Obedien form records the visitor's choices itself; our own checkbox
    // (Obedien not set up for the page, or not reachable) is recorded here.
    if (body.consentRecorded !== true) await recordConsentGiven('contact', contact.email, CONTACT_CONSENT_TEXT);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('[demo-request] failed:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Something went wrong. Please call or email us instead.' }, { status: 500 });
  }
}
