import { NextRequest, NextResponse } from 'next/server';
import { orgInfrastructureClient, ORG_NETWORK_ACTIONS } from '@/lib/orgInfrastructureClient';
import { takeActionSlot } from '@/lib/infrastructure/actionRateLimit';
import { getDatabaseConfig } from '@/lib/infrastructure/databaseConfigStore';
import { getStorageConfig } from '@/lib/infrastructure/storageConfigStore';
import { runDatabaseCheck } from '@/lib/infrastructure/connectionTest';
import { runStorageCheck } from '@/lib/infrastructure/storageTest';
import { refreshStorageSnapshot } from '@/lib/infrastructure/storageRouter';

// "Verify connection" for the organization's CONFIGURED database or storage
// (set up by NANTA TECH). Records the result like the Platform's test; never
// activates anything. Body: { target: 'database' | 'storage' }.

export async function POST(request: NextRequest) {
  const ctx = await orgInfrastructureClient(request);
  if (ctx instanceof NextResponse) return ctx;
  const body = (await request.json().catch(() => null)) as { target?: unknown } | null;
  const target = body?.target;
  if (target !== 'database' && target !== 'storage') return NextResponse.json({ error: 'Unknown target.' }, { status: 400 });
  if (target === 'database') {
    const config = await getDatabaseConfig(ctx.orgId);
    if (config.mode !== 'dedicated' || !config.version || config.status === 'disabled') {
      return NextResponse.json({ error: 'There is no dedicated database to verify.' }, { status: 409 });
    }
  } else {
    const config = await getStorageConfig(ctx.orgId);
    if (config.mode === 'shared' || !config.bucket || config.status === 'disabled') {
      return NextResponse.json({ error: 'There is no storage location of your own to verify.' }, { status: 409 });
    }
  }
  if (!(await takeActionSlot(`infra-net:${ctx.orgId}`, ORG_NETWORK_ACTIONS.max, ORG_NETWORK_ACTIONS.windowMs))) {
    return NextResponse.json({ error: 'Too many connection tests. Wait a few minutes.' }, { status: 429 });
  }
  const outcome = target === 'database' ? await runDatabaseCheck(ctx.orgId, ctx.who) : await runStorageCheck(ctx.orgId, ctx.who);
  if (target === 'storage') await refreshStorageSnapshot().catch(() => undefined);
  await ctx.audit(target === 'database' ? 'Database connection verified by organization' : 'Storage verified by organization', { ok: outcome.ok, latencyMs: outcome.latencyMs });
  return NextResponse.json({ ok: outcome.ok, latencyMs: outcome.latencyMs });
}
