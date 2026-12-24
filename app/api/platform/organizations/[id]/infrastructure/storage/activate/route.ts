import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findOrganization } from '@/lib/platform/store';
import { activateStorageConfig } from '@/lib/infrastructure/storageConfigStore';
import { StorageInputError } from '@/lib/infrastructure/storageConfigRules';
import { refreshStorageSnapshot } from '@/lib/infrastructure/storageRouter';

// New uploads of this organization go to its own location from now on.
// Existing files stay where they are and remain readable (the shared store is
// always checked after the organization's location). Requires a successful
// test of the current configuration within 24 hours.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageInfrastructure', { stepUp: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const org = isUuid(id) ? await findOrganization(id) : null;
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'Deleted organizations are read-only.' }, { status: 409 });
  try {
    const config = await activateStorageConfig(id, auth.viewer.email);
    await refreshStorageSnapshot().catch(() => undefined);
    await auth.audit('Storage activated', id, { bucket: config.bucket, region: config.region, prefix: config.prefix, version: config.version });
    return NextResponse.json({ config });
  } catch (error) {
    if (error instanceof StorageInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
