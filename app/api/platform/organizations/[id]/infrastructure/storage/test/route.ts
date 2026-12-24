import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findOrganization } from '@/lib/platform/store';
import { runStorageCheck } from '@/lib/infrastructure/storageTest';
import { StorageInputError } from '@/lib/infrastructure/storageConfigRules';

// "Test storage": ownership, write with encryption, read back, delete.
// Records the result; never activates.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageInfrastructure');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id) || !(await findOrganization(id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const outcome = await runStorageCheck(id, auth.viewer.email);
    await auth.audit('Storage tested', id, { ok: outcome.ok, latencyMs: outcome.latencyMs, message: outcome.message });
    return NextResponse.json({ outcome });
  } catch (error) {
    if (error instanceof StorageInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
