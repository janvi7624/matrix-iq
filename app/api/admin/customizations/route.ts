import { NextRequest, NextResponse } from 'next/server';
import { customizationClient } from '@/lib/customizationClient';
import { createCustomization, listCustomizations } from '@/lib/platform/customizationStore';
import { clientView, CustomizationInputError, parseRequestDetails } from '@/lib/platform/customizationRules';
import { customizationRequestNotice } from '@/lib/platform/notificationRules';
import { notifyPlatform } from '@/lib/platform/notifications';

// An organization's customization requests to NANTA TECH: list, and ask for
// a new one. Only what the client may see is returned (clientView).
export async function GET(request: NextRequest) {
  const ctx = await customizationClient(request);
  if (ctx instanceof NextResponse) return ctx;
  const rows = await listCustomizations({ organizationId: ctx.orgId });
  return NextResponse.json({ requests: rows.map((r) => clientView(r, [], [])) });
}

export async function POST(request: NextRequest) {
  const ctx = await customizationClient(request);
  if (ctx instanceof NextResponse) return ctx;
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  try {
    // A client describes what they need; NANTA writes the specification.
    const details = parseRequestDetails({ title: body.title, category: body.category, scope: body.scope, priority: body.priority });
    const created = await createCustomization({ organizationId: ctx.orgId, details, via: 'organization', requestedBy: ctx.actor.name, actor: ctx.actor });
    await ctx.audit('Customization requested by organization', { id: created.id, number: created.number, title: created.title });
    await notifyPlatform(customizationRequestNotice(created));
    return NextResponse.json({ request: clientView(created, [], []) }, { status: 201 });
  } catch (error) {
    if (error instanceof CustomizationInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
