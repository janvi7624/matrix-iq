import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { getCustomization, listEvents, listMilestones, updateDetails, updatePlanning, updatePricing } from '@/lib/platform/customizationStore';
import { listInvoices } from '@/lib/platform/billing';
import { CustomizationInputError, parseMilestones, parsePlanning, parsePricingInput, parseRequestDetails } from '@/lib/platform/customizationRules';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  const auth = await platformRoute(request, 'viewOrganizations');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const r = isUuid(id) ? await getCustomization(id) : null;
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const [milestones, events, invoices] = await Promise.all([listMilestones(id), listEvents(id), listInvoices({ customizationId: id })]);
  return NextResponse.json({ request: r, milestones, events, invoices });
}

/** { section: 'details' | 'planning' | 'pricing', ... } */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const auth = await platformRoute(request, 'manageCustomizations');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const r = isUuid(id) ? await getCustomization(id) : null;
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const actor = { type: 'platform' as const, name: auth.viewer.email };
  try {
    if (body.section === 'details') {
      await updateDetails(id, parseRequestDetails(body), actor);
      await auth.audit('Customization details updated', r.organizationId, { id, number: r.number });
    } else if (body.section === 'planning') {
      const planning = parsePlanning(body);
      await updatePlanning(id, planning, actor);
      await auth.audit('Customization planning updated', r.organizationId, { id, number: r.number, eta: planning.eta, assignees: planning.assignees });
    } else if (body.section === 'pricing') {
      const pricing = parsePricingInput(body);
      const milestones = parseMilestones(body.milestones);
      await updatePricing(id, pricing, milestones, actor);
      await auth.audit('Customization pricing set', r.organizationId, { id, number: r.number, ...pricing, milestones: milestones.length });
    } else {
      return NextResponse.json({ error: 'Unknown section.' }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof CustomizationInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
