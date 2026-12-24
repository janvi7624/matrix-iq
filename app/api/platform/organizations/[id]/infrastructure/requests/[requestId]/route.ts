import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { requireStepUp } from '@/lib/platform/stepUp';
import { findOrganization } from '@/lib/platform/store';
import { changeRequestView } from '@/lib/infrastructure/changeRequestRules';
import { approveChangeRequest, ChangeRequestStateError, getChangeRequest, rejectChangeRequest, testChangeRequest } from '@/lib/infrastructure/changeRequestStore';
import { InfraInputError } from '@/lib/infrastructure/databaseConfigRules';
import { StorageInputError } from '@/lib/infrastructure/storageConfigRules';
import { SecretUnavailableError } from '@/lib/infrastructure/secrets';

// Decide an organization's infrastructure change request — Platform owners
// only (manageInfrastructure). Body: { action: 'approve' | 'reject' | 'test', note? }.
//   approve  applies configuration changes as a DRAFT (it must still be
//            tested; a database still needs the managed migration). A password
//            rotation for a live database is tested first, then swapped.
//   reject   the submitted password is destroyed.
//   test     tries the submitted connection; changes nothing.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string; requestId: string }> }) {
  const auth = await platformRoute(request, 'manageInfrastructure');
  if (auth instanceof NextResponse) return auth;
  const { id, requestId } = await params;
  const org = isUuid(id) ? await findOrganization(id) : null;
  const row = org && isUuid(requestId) ? await getChangeRequest(requestId, id) : null;
  if (!org || !row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { action?: unknown; note?: unknown } | null;
  const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 2000) : '';
  try {
    if (body?.action === 'approve') {
      // Approving changes where the organization's data lives: a fresh code first.
      const denied = requireStepUp(request, auth.viewer);
      if (denied) return denied;
      if (org.status === 'deleted') return NextResponse.json({ error: 'Deleted organizations are read-only.' }, { status: 409 });
      const { request: updated, applied } = await approveChangeRequest(requestId, id, auth.viewer.email, note);
      await auth.audit('Infrastructure change request approved', id, { requestId, kind: row.kind, applied });
      return NextResponse.json({ request: changeRequestView(updated), applied });
    }
    if (body?.action === 'reject') {
      if (!note) return NextResponse.json({ error: 'Say why, for the organization.' }, { status: 400 });
      const updated = await rejectChangeRequest(requestId, id, auth.viewer.email, note);
      await auth.audit('Infrastructure change request declined', id, { requestId, kind: row.kind });
      return NextResponse.json({ request: changeRequestView(updated) });
    }
    if (body?.action === 'test') {
      const result = await testChangeRequest(requestId, id, auth.viewer.email, 'platform');
      await auth.audit('Infrastructure change request tested', id, { requestId, ok: result.ok, latencyMs: result.latencyMs });
      return NextResponse.json({ result });
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (error) {
    if (error instanceof ChangeRequestStateError || error instanceof SecretUnavailableError) return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof InfraInputError || error instanceof StorageInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
