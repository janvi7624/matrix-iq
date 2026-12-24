import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { orgInfrastructureClient, ORG_NETWORK_ACTIONS } from '@/lib/orgInfrastructureClient';
import { changeRequestView } from '@/lib/infrastructure/changeRequestRules';
import { cancelChangeRequest, ChangeRequestStateError, getChangeRequest, testChangeRequest } from '@/lib/infrastructure/changeRequestStore';
import { takeActionSlot } from '@/lib/infrastructure/actionRateLimit';

// One of the organization's own requests: cancel it, or try its connection
// before NANTA TECH decides. Body: { action: 'cancel' | 'test' }.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await orgInfrastructureClient(request);
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  // Scoped to the session's organization: another organization's id is "not found".
  const row = isUuid(id) ? await getChangeRequest(id, ctx.orgId) : null;
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  try {
    if (body?.action === 'cancel') {
      const updated = await cancelChangeRequest(id, ctx.orgId, ctx.who);
      await ctx.audit('Infrastructure change request cancelled by organization', { id, kind: row.kind });
      return NextResponse.json({ request: changeRequestView(updated) });
    }
    if (body?.action === 'test') {
      if (!(await takeActionSlot(`infra-net:${ctx.orgId}`, ORG_NETWORK_ACTIONS.max, ORG_NETWORK_ACTIONS.windowMs))) {
        return NextResponse.json({ error: 'Too many connection tests. Wait a few minutes.' }, { status: 429 });
      }
      const result = await testChangeRequest(id, ctx.orgId, ctx.who, 'organization');
      await ctx.audit('Infrastructure change request tested by organization', { id, ok: result.ok, latencyMs: result.latencyMs });
      return NextResponse.json({ result });
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (error) {
    if (error instanceof ChangeRequestStateError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
