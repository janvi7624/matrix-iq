import { after, NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findOrganization } from '@/lib/platform/store';
import { getDatabaseConfig } from '@/lib/infrastructure/databaseConfigStore';
import { openMigration } from '@/lib/infrastructure/migration/migrationStore';
import { migrationRunning } from '@/lib/infrastructure/migration/runner';
import { prepareState, PrepareStateError, startPrepare } from '@/lib/infrastructure/prepareDatabase';

// "Set up tables" for an organization's own database
// (docs/enterprise-saas-audit.md §31): runs this build's migrations on it,
// then tests the connection. GET: the current run's state (polled).

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'viewInfrastructure');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id) || !(await findOrganization(id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(prepareState(id));
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageInfrastructure', { stepUp: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const org = isUuid(id) ? await findOrganization(id) : null;
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'Deleted organizations are read-only.' }, { status: 409 });
  const config = await getDatabaseConfig(id);
  if (config.mode !== 'dedicated' || config.version === 0) return NextResponse.json({ error: 'Save the organization’s database URL first.' }, { status: 409 });
  if (config.status === 'disabled') return NextResponse.json({ error: 'This database configuration is disabled.' }, { status: 409 });
  // A move that is copying or checking must finish first. Once the organization
  // is served from its own database (cut over, copy-back done or kept) and
  // nothing is running, its schema must still be kept current — otherwise the
  // router refuses it as "schema behind" for the whole rollback window.
  const open = await openMigration(id);
  if (open && !(open.status === 'cut_over' && !migrationRunning(open.id))) {
    return NextResponse.json({ error: 'A data move for this organization is open. Finish it first.' }, { status: 409 });
  }
  try {
    const done = startPrepare(id, auth.viewer.email);
    after(() => done);
    await auth.audit('Own database tables set up (migrations started)', id, { configVersion: config.version });
    return NextResponse.json(prepareState(id), { status: 202 });
  } catch (error) {
    if (error instanceof PrepareStateError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
