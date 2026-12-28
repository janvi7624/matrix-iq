import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden, jsonBody } from '@/lib/hiring/route';
import { updateConnector, deleteConnector, findConnector, parseConnectorInput } from '@/lib/hiring/connectorStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Params) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canManageConnectors) return forbidden();
    const { id } = await params;
    const body = await jsonBody(request);
    const status = body.status === 'disconnected' ? 'disconnected' : body.status === 'connected' ? 'connected' : undefined;
    const before = await findConnector(id);
    if (!before) return NextResponse.json({ error: 'Connector not found' }, { status: 404 });
    const connector = await updateConnector(id, { ...parseConnectorInput({ name: before.name, website_url: before.website_url, allowed_origins: before.allowed_origins, ...body }), status });
    if (!connector) return NextResponse.json({ error: 'Connector not found' }, { status: 404 });
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'hiring_connector', entityId: id, action: `Connector updated: ${connector.name}`, previousStatus: before.status, newStatus: connector.status, ip: getClientIp(request) });
    return NextResponse.json({ connector });
  });
}

export async function DELETE(request: NextRequest, { params }: Params) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canManageConnectors) return forbidden();
    const { id } = await params;
    if (!(await deleteConnector(id))) return NextResponse.json({ error: 'Connector not found' }, { status: 404 });
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'hiring_connector', entityId: id, action: 'Connector removed', previousStatus: 'connected', newStatus: 'deleted', ip: getClientIp(request) });
    return NextResponse.json({ ok: true });
  });
}
