import { NextRequest, NextResponse } from 'next/server';
import { orgInfrastructureClient } from '@/lib/orgInfrastructureClient';
import { loadOrgInfrastructure } from '@/lib/infrastructure/orgInfrastructureLoad';
import { listChangeRequests } from '@/lib/infrastructure/changeRequestStore';
import { changeRequestView } from '@/lib/infrastructure/changeRequestRules';

// The organization's infrastructure, masked, and its change requests
// (docs/enterprise-saas-audit.md §15). Never returns a secret, a secret
// reference, a full host, bucket or account number.

export async function GET(request: NextRequest) {
  const ctx = await orgInfrastructureClient(request);
  if (ctx instanceof NextResponse) return ctx;
  const [view, requests] = await Promise.all([loadOrgInfrastructure(ctx.orgId), listChangeRequests(ctx.orgId)]);
  return NextResponse.json({ view, requests: requests.map(changeRequestView) }, { headers: { 'Cache-Control': 'private, no-store' } });
}
