import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findOrganization } from '@/lib/platform/store';
import { storageSetup } from '@/lib/infrastructure/storageSetup';
import { getStorageConfig, saveStorageConfig } from '@/lib/infrastructure/storageConfigStore';
import { parseStorageConfigInput, StorageInputError } from '@/lib/infrastructure/storageConfigRules';

// One organization's file storage location (docs/enterprise-saas-audit.md
// §13). No credentials are accepted or returned: NANTA's S3 principal is
// granted access by the customer's bucket policy.

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'viewInfrastructure');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id) || !(await findOrganization(id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(await storageSetup(id));
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageInfrastructure', { stepUp: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const org = isUuid(id) ? await findOrganization(id) : null;
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'Deleted organizations are read-only.' }, { status: 409 });
  try {
    const input = parseStorageConfigInput(await request.json().catch(() => null));
    const before = await getStorageConfig(id);
    const saved = await saveStorageConfig(id, input, auth.viewer.email);
    if (saved.version !== before.version) {
      await auth.audit('Storage configuration saved', id, {
        mode: input.mode,
        bucket: input.bucket,
        region: input.region,
        prefix: input.prefix,
        kmsKeyArn: input.kmsKeyArn,
        expectedBucketOwner: input.expectedBucketOwner,
        version: saved.version
      });
    }
    return NextResponse.json(await storageSetup(id));
  } catch (error) {
    if (error instanceof StorageInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
