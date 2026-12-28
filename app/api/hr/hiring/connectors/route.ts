import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden, jsonBody } from '@/lib/hiring/route';
import { listConnectors, createConnector, parseConnectorInput } from '@/lib/hiring/connectorStore';
import { CONNECTOR_DEFINITIONS } from '@/lib/hiring/connectors';
import { listOpenJobs } from '@/lib/hiring/jobStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { publicOrigin } from '@/lib/hiring/publicCareers';

export async function GET(request: NextRequest) {
  return hiringRoute(request, async ({ access }) => {
    if (!access.canManageConnectors) return forbidden();
    const [connectors, openJobs] = await Promise.all([listConnectors(), listOpenJobs()]);
    return NextResponse.json({
      definitions: CONNECTOR_DEFINITIONS,
      connectors,
      origin: publicOrigin(request),
      openJobs: openJobs.map((j) => ({ id: j.id, slug: j.slug, title: j.title, job_code: j.job_code, applications: j.applications }))
    });
  });
}

export async function POST(request: NextRequest) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canManageConnectors) return forbidden();
    const body = await jsonBody(request);
    const connector = await createConnector(String(body.type || 'website'), parseConnectorInput(body), viewer.userId);
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'hiring_connector', entityId: connector.id, action: `Connector added: ${connector.name}`, previousStatus: '', newStatus: connector.status, ip: getClientIp(request) });
    return NextResponse.json({ connector }, { status: 201 });
  });
}
