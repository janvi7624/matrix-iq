import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden } from '@/lib/hiring/route';
import { rotateConnectorKey, revokeConnectorKey } from '@/lib/hiring/connectorStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

type Params = { params: Promise<{ id: string }> };

// Generate / rotate the server API key. The raw key is in THIS response only.
export async function POST(request: NextRequest, { params }: Params) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canManageConnectors) return forbidden();
    const { id } = await params;
    const result = await rotateConnectorKey(id);
    if (!result) return NextResponse.json({ error: 'Connector not found' }, { status: 404 });
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'hiring_connector', entityId: id, action: 'Connector API key generated', previousStatus: '', newStatus: result.connector.api_key_prefix, ip: getClientIp(request) });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  });
}

export async function DELETE(request: NextRequest, { params }: Params) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canManageConnectors) return forbidden();
    const { id } = await params;
    const connector = await revokeConnectorKey(id);
    if (!connector) return NextResponse.json({ error: 'Connector not found' }, { status: 404 });
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'hiring_connector', entityId: id, action: 'Connector API key revoked', previousStatus: '', newStatus: '', ip: getClientIp(request) });
    return NextResponse.json({ connector });
  });
}
