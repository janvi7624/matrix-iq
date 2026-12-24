import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { openMigration } from '@/lib/infrastructure/migration/migrationStore';
import { findOrganization } from '@/lib/platform/store';
import { setDatabaseConfigDisabled } from '@/lib/infrastructure/databaseConfigStore';
import { InfraInputError } from '@/lib/infrastructure/databaseConfigRules';

// Disable / re-enable a configuration that is NOT serving the organization.
// Nothing is deleted. An active database is taken out of use by a managed
// rollback (Phase 6), never here.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageInfrastructure', { stepUp: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id) || !(await findOrganization(id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { disabled?: unknown } | null;
  if (typeof body?.disabled !== 'boolean') return NextResponse.json({ error: 'Say whether to disable or enable.' }, { status: 400 });
  // A migration copies to this exact configuration; it can't change underneath it.
  if (await openMigration(id)) return NextResponse.json({ error: 'A data migration for this organization is open. Finish, roll back or abort it first.' }, { status: 409 });
  try {
    const config = await setDatabaseConfigDisabled(id, body.disabled, auth.viewer.email);
    await auth.audit(body.disabled ? 'Database configuration disabled' : 'Database configuration re-enabled', id, { version: config.version });
    return NextResponse.json({ config });
  } catch (error) {
    if (error instanceof InfraInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
