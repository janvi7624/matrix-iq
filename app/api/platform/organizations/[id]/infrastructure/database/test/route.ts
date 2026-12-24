import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findOrganization } from '@/lib/platform/store';
import { runDatabaseCheck } from '@/lib/infrastructure/connectionTest';
import { InfraInputError } from '@/lib/infrastructure/databaseConfigRules';

// "Test connection": connects once to the saved configuration and records the
// result. Never activates the database — routing an organization to it is the
// managed cut-over (Phase 6).

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageInfrastructure');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id) || !(await findOrganization(id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const outcome = await runDatabaseCheck(id, auth.viewer.email);
    await auth.audit('Database connection tested', id, {
      ok: outcome.ok,
      latencyMs: outcome.latencyMs,
      tls: outcome.tls,
      schemaVersion: outcome.schemaVersion,
      message: outcome.message
    });
    return NextResponse.json({ outcome });
  } catch (error) {
    if (error instanceof InfraInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
