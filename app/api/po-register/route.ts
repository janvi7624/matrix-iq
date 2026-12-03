import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { getClientIp } from '@/lib/requestIp';
import { logAudit } from '@/lib/auditLogStore';
import { isModuleAccessAllowed } from '@/lib/moduleConfigStore';
import { PoRegisterUnavailableError, createPoRegisterEntry, listPoRegister } from '@/lib/poRegisterStore';
import { PO_REGISTER_MODULE_KEY, validatePoRegisterInput } from '@/lib/poRegisterShared';
import { canDeletePoRegister } from '@/lib/poRegisterAccess';

// Regular PO Register — list + create. Everyone with the module sees the
// whole register (it is a shared company register, not personal records).

function unavailable(error: unknown) {
  return error instanceof PoRegisterUnavailableError ? NextResponse.json({ error: error.message }, { status: 503 }) : null;
}

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await isModuleAccessAllowed(PO_REGISTER_MODULE_KEY, { role: viewer.role, isPrivileged: viewer.isPrivileged }))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  try {
    const rows = await listPoRegister();
    const canDelete = await canDeletePoRegister(viewer);
    return NextResponse.json({ rows: rows.map((r) => ({ ...r, can_delete: canDelete })) });
  } catch (error) {
    return unavailable(error) ?? apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await isModuleAccessAllowed(PO_REGISTER_MODULE_KEY, { role: viewer.role, isPrivileged: viewer.isPrivileged }))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const validated = validatePoRegisterInput(await request.json().catch(() => null));
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });
  try {
    const record = await createPoRegisterEntry(validated.value, { id: viewer.userId, name: viewer.name || viewer.username });
    void logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'po_register',
      entityId: record.id,
      action: `PO added to register: ${record.po_number} (${record.customer_name})`,
      previousStatus: '',
      newStatus: record.order_status,
      ip: getClientIp(request)
    });
    return NextResponse.json({ ...record, can_delete: await canDeletePoRegister(viewer) }, { status: 201 });
  } catch (error) {
    return unavailable(error) ?? apiErrorResponse(error);
  }
}
