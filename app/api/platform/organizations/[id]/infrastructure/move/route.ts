import { after, NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findOrganization } from '@/lib/platform/store';
import { getDatabaseConfig } from '@/lib/infrastructure/databaseConfigStore';
import { getStorageConfig } from '@/lib/infrastructure/storageConfigStore';
import { listMigrations, MigrationStateError, openMigration } from '@/lib/infrastructure/migration/migrationStore';
import { migrationProgress, migrationRunning, startMigration, startRollback } from '@/lib/infrastructure/migration/runner';
import { dedicatedDatabasesEnabled } from '@/lib/infrastructure/databaseRouter';
import { fileMoveRunning, fileMovesAvailable, FileMoveStateError, listFileMoves, startFileMove } from '@/lib/infrastructure/fileMove';
import { moveDirection, movePlan, type MoveState } from '@/lib/infrastructure/movePlan';

// "Move all data" (docs/enterprise-saas-audit.md §30): one button per
// direction that moves both the database and the files of an organization.
//   to_own    database: copy + verify + cut over (lib/infrastructure/migration)
//             files: NANTA's bucket → the organization's (lib/infrastructure/fileMove)
//   to_nanta  database: copies everything back and verifies it, then waits:
//             the person chooses to switch to NANTA's database or keep theirs
//             (migration/[migrationId] actions 'rollback' / 'keep_own')
//             files: the organization's bucket → NANTA's
// Whatever is set up is moved; each part runs in the background and is
// polled through GET. Nothing is deleted on either side.

async function loadState(orgId: string): Promise<MoveState> {
  const [database, storage, migrations, moves] = await Promise.all([getDatabaseConfig(orgId), getStorageConfig(orgId), listMigrations(orgId, 1), listFileMoves(orgId, 1)]);
  return {
    database: { mode: database.mode, status: database.status, version: database.version },
    storage: { mode: storage.mode, status: storage.status, activatedAt: storage.activatedAt, version: storage.version },
    migration: migrations[0]
      ? {
          id: migrations[0].id,
          status: migrations[0].status,
          step: migrations[0].step,
          error: migrations[0].error,
          runningHere: migrationRunning(migrations[0].id),
          rowsCopied: Number(migrations[0].rows_copied),
          progress: migrationProgress(migrations[0].id)
        }
      : null,
    fileMove: moves[0]
      ? {
          id: moves[0].id,
          direction: moves[0].direction,
          status: moves[0].status,
          step: moves[0].step,
          filesTotal: moves[0].files_total,
          filesCopied: moves[0].files_copied,
          filesSkipped: moves[0].files_skipped,
          bytesCopied: Number(moves[0].bytes_copied),
          message: moves[0].message,
          error: moves[0].error,
          createdAt: moves[0].created_at,
          runningHere: fileMoveRunning(moves[0].id)
        }
      : null,
    fileMovesAvailable: fileMovesAvailable(),
    routingEnabled: dedicatedDatabasesEnabled()
  };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'viewInfrastructure');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id) || !(await findOrganization(id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const state = await loadState(id);
  return NextResponse.json({ ...state, plan: { to_own: movePlan(state, 'to_own'), to_nanta: movePlan(state, 'to_nanta') } });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageInfrastructure', { stepUp: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const org = isUuid(id) ? await findOrganization(id) : null;
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'Deleted organizations are read-only.' }, { status: 409 });
  const direction = moveDirection((await request.json().catch(() => null))?.direction);
  if (!direction) return NextResponse.json({ error: 'Unknown direction.' }, { status: 400 });

  const plan = movePlan(await loadState(id), direction);
  if (!plan.database && !plan.files) return NextResponse.json({ error: plan.reasons.join(' ') || 'There is nothing to move.' }, { status: 409 });

  const started: string[] = [];
  const errors: string[] = [];
  const by = auth.viewer.email;
  if (plan.database) {
    try {
      if (direction === 'to_own') {
        const { id: migrationId, done } = await startMigration(id, by, undefined, { autoCutover: true });
        after(() => done);
        await auth.audit('Data move started (database → own)', id, { migrationId });
      } else {
        const open = await openMigration(id);
        if (!open) throw new MigrationStateError('There is no moved database to bring back.');
        const { done } = await startRollback(open.id, by, undefined, { copyOnly: true });
        after(() => done);
        await auth.audit('Data move started (database copied back to NANTA)', id, { migrationId: open.id });
      }
      started.push('database');
    } catch (error) {
      if (error instanceof MigrationStateError) errors.push(`Database: ${error.message}`);
      else if ((error as { name?: string })?.name === 'SequelizeUniqueConstraintError') errors.push('Database: a move is already open.');
      else throw error;
    }
  }
  if (plan.files) {
    try {
      const { id: moveId, done } = await startFileMove(id, direction, by);
      after(() => done);
      await auth.audit(direction === 'to_own' ? 'Data move started (files → own)' : 'Data move started (files → NANTA)', id, { moveId });
      started.push('files');
    } catch (error) {
      if (error instanceof FileMoveStateError) errors.push(`Files: ${error.message}`);
      else if ((error as { name?: string })?.name === 'SequelizeUniqueConstraintError') errors.push('Files: a move is already running.');
      else throw error;
    }
  }
  if (!started.length) return NextResponse.json({ error: errors.join(' ') }, { status: 409 });
  return NextResponse.json({ started, errors, notMoved: plan.reasons }, { status: 202 });
}
