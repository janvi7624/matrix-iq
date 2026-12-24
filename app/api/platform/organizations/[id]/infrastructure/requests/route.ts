import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findOrganization } from '@/lib/platform/store';
import { listChangeRequests } from '@/lib/infrastructure/changeRequestStore';
import { changeRequestView } from '@/lib/infrastructure/changeRequestRules';

// An organization's infrastructure change requests (docs/enterprise-saas-audit.md §15).
// The same view the organization sees: never a password or its reference.

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'viewInfrastructure');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id) || !(await findOrganization(id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ requests: (await listChangeRequests(id)).map(changeRequestView) });
}
