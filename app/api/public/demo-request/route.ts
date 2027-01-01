import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { takeRateLimitSlots } from '@/lib/platform/rateLimits';
import { ingestDemoRequest } from '@/lib/demoRequestIntake';
import { ModulePricingError, parseModuleSelection, priceModules, publicCatalog, type ModuleBill } from '@/lib/platform/modulePricing';
import { loadModulePricing } from '@/lib/platform/modulePricingStore';
import { ingestQuoteRequest } from '@/lib/quoteRequestIntake';
import { INDUSTRY_OPTIONS, INTEREST_OPTIONS, TEAM_SIZE_OPTIONS } from '@/lib/landingContent';

// PUBLIC (no session) — the website's "Request a demo" form and
// the subscription request on /pricing. Guarded by a
// honeypot field, a per-IP rate limit and strict field validation. The reply
// is the same whether the lead was new or merged, so it reveals nothing about
// who is already a customer.

// 5 per IP per hour, counted in lib/platform/rateLimits.ts (shared by every
// app instance and kept across restarts, docs/enterprise-saas-audit.md §20).
const DEMO_REQUEST_LIMIT = { max: 5, windowMs: 60 * 60 * 1000 };

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  // Honeypot: real visitors never see or fill this field. Pretend success.
  if (str(body.website, 200)) return NextResponse.json({ ok: true });

  const ip = getClientIp(request) || 'unknown';
  if (!(await takeRateLimitSlots([`demo-request:${ip}`], DEMO_REQUEST_LIMIT))) {
    return NextResponse.json({ error: 'Too many requests. Please try again later, or call us.' }, { status: 429 });
  }

  const name = str(body.name, 120);
  const company = str(body.company, 160);
  const email = str(body.email, 160).toLowerCase();
  const mobileDigits = str(body.mobile, 30).replace(/[^\d+]/g, '');
  const errors: Record<string, string> = {};
  if (name.length < 2) errors.name = 'Please enter your name.';
  if (company.length < 2) errors.company = 'Please enter your company.';
  if (!EMAIL_RE.test(email)) errors.email = 'Please enter a valid email.';
  if (mobileDigits.replace(/\D/g, '').length < 8 || mobileDigits.replace(/\D/g, '').length > 15) errors.mobile = 'Please enter a valid mobile number.';
  if (body.consent !== true) errors.consent = 'Please agree to be contacted.';
  if (Object.keys(errors).length) return NextResponse.json({ error: 'Please check the highlighted fields.', fields: errors }, { status: 400 });

  const interests = Array.isArray(body.interests) ? body.interests.filter((i: unknown): i is string => typeof i === 'string' && INTEREST_OPTIONS.includes(i)) : [];
  // Allow-list, never free text: this is a public endpoint, and these three
  // values are stored as structured columns that rules read, so anything not
  // on the list becomes '' rather than being persisted as typed.
  const industry = INDUSTRY_OPTIONS.includes(body.industry) ? (body.industry as string) : '';
  const teamSize = TEAM_SIZE_OPTIONS.includes(body.teamSize) ? (body.teamSize as string) : '';
  const preferredDate = /^\d{4}-\d{2}-\d{2}$/.test(str(body.preferredDate, 10)) ? str(body.preferredDate, 10) : '';

  try {
    const contact = {
      name,
      company,
      mobile: mobileDigits,
      email,
      designation: str(body.designation, 120),
      city: str(body.city, 80),
      industry,
      teamSize,
      interests,
      preferredDate,
      message: typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : ''
    };
    // From /pricing: the picked modules, users, storage and billing cycle.
    // Keys and numbers only, priced here. It goes to the Platform
    // (Subscription requests), its own row every time — not a lead in any
    // organization.
    if (body.subscription) {
      const catalog = publicCatalog(await loadModulePricing());
      const bill: ModuleBill = priceModules(catalog, parseModuleSelection(catalog, body.subscription));
      await ingestQuoteRequest({ ...contact, bill, organizationId: null, source: 'website', ip });
    } else await ingestDemoRequest(contact, ip);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof ModulePricingError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('[demo-request] failed:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Something went wrong. Please call or email us instead.' }, { status: 500 });
  }
}
