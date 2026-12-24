import { after, NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findMigration, MigrationStateError } from '@/lib/infrastructure/migration/migrationStore';
import { abortMigration, cutOver, keepOwnDatabase, startRollback } from '@/lib/infrastructure/migration/runner';

// Act on one migration (docs/enterprise-saas-audit.md §14). Owners only,
// with step-up. Body: { action: 'cutover' | 'rollback' | 'abort' | 'keep_own' }.
//   rollback   switch the organization to NANTA's database (after its data
//              was copied back), or retry a switch that failed
//   keep_own   after a copy back: stay on the organization's own database

const ACTIONS = ['cutover', 'rollback', 'abort', 'keep_own'] as const;
type Action = (typeof ACTIONS)[number];

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string; migrationId: string }> }) {
  const auth = await platformRoute(request, 'manageInfrastructure', { stepUp: true });
  if (auth instanceof NextResponse) return auth;
  const { id, migrationId } = await params;
  const migration = isUuid(id) && isUuid(migrationId) ? await findMigration(migrationId) : null;
  // The organization in the path must own the migration.
  if (!migration || migration.organization_id !== id) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  const action = body?.action as Action;
  if (!ACTIONS.includes(action)) return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  try {
    if (action === 'cutover') {
      await cutOver(migrationId, auth.viewer.email);
      await auth.audit('Data migration cut over', id, { migrationId });
      return NextResponse.json({ ok: true });
    }
    if (action === 'rollback') {
      const { done } = await startRollback(migrationId, auth.viewer.email);
      after(() => done);
      await auth.audit('Data migration rollback started', id, { migrationId });
      return NextResponse.json({ ok: true }, { status: 202 });
    }
    if (action === 'keep_own') {
      await keepOwnDatabase(migrationId, auth.viewer.email);
      await auth.audit('Data migration: kept own database after copy back', id, { migrationId });
      return NextResponse.json({ ok: true });
    }
    await abortMigration(migrationId, auth.viewer.email);
    await auth.audit('Data migration aborted', id, { migrationId });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof MigrationStateError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
