import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { getClientIp } from '@/lib/requestIp';
import { logAudit } from '@/lib/auditLogStore';
import { isUuid } from '@/lib/db';
import { isModuleAccessAllowed } from '@/lib/moduleConfigStore';
import {
  PoRegisterUnavailableError,
  deletePoRegisterEntry,
  findPoRegisterEntry,
  updatePoRegisterEntry
} from '@/lib/poRegisterStore';
import { PO_REGISTER_MODULE_KEY, validatePoRegisterInput } from '@/lib/poRegisterShared';
import { canDeletePoRegister } from '@/lib/poRegisterAccess';

// Edit (anyone with the module — dispatch/invoice details are filled in
// later by whoever handles them) and delete (admins and the Back Office
// manager only — lib/poRegisterAccess.ts).

function unavailable(error: unknown) {
  return error instanceof PoRegisterUnavailableError ? NextResponse.json({ error: error.message }, { status: 503 }) : null;
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await isModuleAccessAllowed(PO_REGISTER_MODULE_KEY, { role: viewer.role, isPrivileged: viewer.isPrivileged }))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const validated = validatePoRegisterInput(await request.json().catch(() => null));
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });
  try {
    const existing = await findPoRegisterEntry(id);
    if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const record = await updatePoRegisterEntry(id, validated.value);
    void logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'po_register',
      entityId: id,
      action: `PO register entry updated: ${validated.value.po_number}`,
      previousStatus: existing.order_status,
      newStatus: validated.value.order_status,
      ip: getClientIp(request)
    });
    return NextResponse.json({ ...record, can_delete: await canDeletePoRegister(viewer) });
  } catch (error) {
    return unavailable(error) ?? apiErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await isModuleAccessAllowed(PO_REGISTER_MODULE_KEY, { role: viewer.role, isPrivileged: viewer.isPrivileged }))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const existing = await findPoRegisterEntry(id);
    if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (!(await canDeletePoRegister(viewer))) {
      return NextResponse.json({ error: 'Only an admin or the Back Office manager can delete a PO.' }, { status: 403 });
    }
    await deletePoRegisterEntry(id);
    void logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'po_register',
      entityId: id,
      action: `PO register entry deleted: ${existing.po_number} (${existing.customer_name})`,
      previousStatus: existing.order_status,
      newStatus: 'deleted',
      ip: getClientIp(request)
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return unavailable(error) ?? apiErrorResponse(error);
  }
}
