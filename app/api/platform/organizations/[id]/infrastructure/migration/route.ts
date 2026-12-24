import { after, NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findOrganization } from '@/lib/platform/store';
import { listMigrationLogs, listMigrations, MigrationStateError, writeLockOf } from '@/lib/infrastructure/migration/migrationStore';
import { migrationRunning, RETENTION_DAYS, startMigration } from '@/lib/infrastructure/migration/runner';
import { dedicatedDatabasesEnabled } from '@/lib/infrastructure/databaseRouter';

// Moving an organization's data to its dedicated database
// (docs/enterprise-saas-audit.md §4, §14). GET: the latest migrations, the
// log of the newest one and the organization's write lock. POST: start one.
// The copy runs in the background; the page polls GET.

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'viewInfrastructure');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id) || !(await findOrganization(id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const [migrations, lock] = await Promise.all([listMigrations(id, 10), writeLockOf(id)]);
  const latest = migrations[0] ?? null;
  return NextResponse.json({
    migrations: migrations.map((m) => ({
      ...m,
      rows_copied: Number(m.rows_copied),
      runningHere: migrationRunning(m.id)
    })),
    logs: latest ? await listMigrationLogs(latest.id) : [],
    lock,
    routingEnabled: dedicatedDatabasesEnabled(),
    retentionDays: RETENTION_DAYS
  });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageInfrastructure', { stepUp: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const org = isUuid(id) ? await findOrganization(id) : null;
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'Deleted organizations are read-only.' }, { status: 409 });
  try {
    const { id: migrationId, done } = await startMigration(id, auth.viewer.email);
    after(() => done);
    await auth.audit('Data migration started', id, { migrationId });
    return NextResponse.json({ migrationId }, { status: 202 });
  } catch (error) {
    if (error instanceof MigrationStateError) return NextResponse.json({ error: error.message }, { status: 409 });
    // The partial unique index: another request opened one first.
    if ((error as { name?: string })?.name === 'SequelizeUniqueConstraintError') return NextResponse.json({ error: 'A migration for this organization is already open.' }, { status: 409 });
    throw error;
  }
}
