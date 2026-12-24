import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findOrganization } from '@/lib/platform/store';
import { disableStorageConfig } from '@/lib/infrastructure/storageConfigStore';
import { StorageInputError } from '@/lib/infrastructure/storageConfigRules';
import { refreshStorageSnapshot } from '@/lib/infrastructure/storageRouter';

// New uploads go back to the shared store. Files already in the
// organization's location stay readable there (read-only); nothing is moved
// or deleted.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageInfrastructure', { stepUp: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id) || !(await findOrganization(id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const config = await disableStorageConfig(id, auth.viewer.email);
    await refreshStorageSnapshot().catch(() => undefined);
    await auth.audit('Storage disabled', id, { bucket: config.bucket, version: config.version });
    return NextResponse.json({ config });
  } catch (error) {
    if (error instanceof StorageInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
