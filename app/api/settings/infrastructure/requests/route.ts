import { NextRequest, NextResponse } from 'next/server';
import { orgInfrastructureClient, ORG_NEW_REQUESTS } from '@/lib/orgInfrastructureClient';
import { ChangeRequestInputError, changeRequestView, parseChangeRequest } from '@/lib/infrastructure/changeRequestRules';
import { ChangeRequestStateError, createChangeRequest } from '@/lib/infrastructure/changeRequestStore';
import { SecretUnavailableError } from '@/lib/infrastructure/secrets';
import { takeActionSlot } from '@/lib/infrastructure/actionRateLimit';

// Ask NANTA TECH for an infrastructure change. A submitted password is sealed
// in the vault and never shown again — not to the organization, not to NANTA.

export async function POST(request: NextRequest) {
  const ctx = await orgInfrastructureClient(request);
  if (ctx instanceof NextResponse) return ctx;
  const body = await request.json().catch(() => null);
  let parsed;
  try {
    parsed = parseChangeRequest(body);
  } catch (error) {
    if (error instanceof ChangeRequestInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  if (!(await takeActionSlot(`infra-request:${ctx.orgId}`, ORG_NEW_REQUESTS.max, ORG_NEW_REQUESTS.windowMs))) {
    return NextResponse.json({ error: 'Too many requests. Try again later.' }, { status: 429 });
  }
  try {
    const row = await createChangeRequest(ctx.orgId, parsed, ctx.who);
    await ctx.audit('Infrastructure change requested by organization', { id: row.id, kind: row.kind, passwordSubmitted: !!row.secret_ref });
    return NextResponse.json({ request: changeRequestView(row) }, { status: 201 });
  } catch (error) {
    if (error instanceof ChangeRequestStateError || error instanceof SecretUnavailableError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
