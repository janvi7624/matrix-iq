import { after, NextRequest, NextResponse } from 'next/server';
import { platformRoute } from '@/lib/platform/routeAuth';
import { migrateAllState, MigrateAllStateError, migrationTargets, startMigrateAll } from '@/lib/infrastructure/migrateAll';

// "Run pending migrations" for every database (docs/enterprise-saas-audit.md
// §32). GET: each database and how many migrations it is missing, plus the
// current or last run (polled while it runs). POST: start a run.

export async function GET(request: NextRequest) {
  const auth = await platformRoute(request, 'viewInfrastructure');
  if (auth instanceof NextResponse) return auth;
  const state = migrateAllState();
  // While a run is going its own list is the truth; otherwise read what is pending now.
  const targets = state.running ? state.items : await migrationTargets();
  return NextResponse.json({ targets, run: state });
}

export async function POST(request: NextRequest) {
  const auth = await platformRoute(request, 'manageInfrastructure', { stepUp: true });
  if (auth instanceof NextResponse) return auth;
  try {
    const { done } = await startMigrateAll(auth.viewer.email);
    after(() => done);
    const run = migrateAllState();
    await auth.audit('Pending migrations run started', null, { databases: run.items.map((i) => ({ name: i.key === 'shared' ? 'shared' : i.key, pending: i.pending })) });
    return NextResponse.json({ run }, { status: 202 });
  } catch (error) {
    if (error instanceof MigrateAllStateError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
