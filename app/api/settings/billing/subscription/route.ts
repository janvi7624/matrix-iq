import { NextRequest, NextResponse } from 'next/server';
import { findOrganization } from '@/lib/platform/store';
import { orgBillingUser } from '@/lib/orgBillingAccess';
import { ModulePricingError, parseModuleSelection, priceModules, publicCatalog } from '@/lib/platform/modulePricing';
import { installedFor } from '@/lib/platform/installationCharge';
import { loadModulePricing } from '@/lib/platform/modulePricingStore';
import { replaceOpenRequests } from '@/lib/platform/quoteRequestStore';
import { takeRateLimitSlots } from '@/lib/platform/rateLimits';
import { ingestQuoteRequest } from '@/lib/quoteRequestIntake';
import { getClientIp } from '@/lib/requestIp';

// An organization's own top admin asks for a module-based subscription
// (Administration › MatrixIQ Subscription). The organization is the signed-in
// user's; only what was picked is read from the request, and it is priced
// here. Nothing changes for the organization until the Platform activates it.
const LIMIT = { max: 10, windowMs: 60 * 60 * 1000 };

export async function POST(request: NextRequest) {
  const access = await orgBillingUser();
  if (!access) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if ('denied' in access) return NextResponse.json({ error: 'Only your organization’s top admin can request a subscription.' }, { status: 403 });
  const { orgId, user } = access;
  if (!(await takeRateLimitSlots([`subscription-request:${orgId}`], LIMIT))) {
    return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 });
  }
  const body = await request.json().catch(() => null);
  try {
    const catalog = publicCatalog(await loadModulePricing());
    const bill = priceModules(catalog, parseModuleSelection(catalog, body?.selection), null, await installedFor(orgId));
    const org = await findOrganization(orgId);
    if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const row = await ingestQuoteRequest({
      name: user.name,
      company: org.name,
      email: user.email,
      mobile: user.phone.slice(0, 30),
      designation: '',
      city: '',
      industry: '',
      teamSize: '',
      interests: [],
      preferredDate: '',
      message: typeof body?.message === 'string' ? body.message.trim().slice(0, 2000) : '',
      bill,
      organizationId: orgId,
      source: 'organization',
      ip: getClientIp(request) || ''
    });
    await replaceOpenRequests(orgId, row.id);
    return NextResponse.json({ ok: true, id: row.id }, { status: 201 });
  } catch (error) {
    if (error instanceof ModulePricingError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('[subscription-request] failed:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Could not send the request. Please try again.' }, { status: 500 });
  }
}
