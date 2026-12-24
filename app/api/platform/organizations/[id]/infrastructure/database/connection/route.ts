import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findOrganization } from '@/lib/platform/store';
import { openMigration } from '@/lib/infrastructure/migration/migrationStore';
import { migrationRunning } from '@/lib/infrastructure/migration/runner';
import { changeActiveConnection } from '@/lib/infrastructure/connectionChange';
import { InfraInputError, parseDatabaseConfigInput, sameAsSharedDatabase } from '@/lib/infrastructure/databaseConfigRules';
import { SecretUnavailableError, vaultAvailable } from '@/lib/infrastructure/secrets';
import { localSecretsAllowed } from '@/lib/infrastructure/secretBox';

// "Change database URL" for an organization already served from its own
// database (lib/infrastructure/connectionChange.ts): the same data at a new
// address or with a new password. The URL is split, its password encrypted
// into the vault; the URL itself is never stored, logged or returned.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageInfrastructure', { stepUp: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const org = isUuid(id) ? await findOrganization(id) : null;
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'Deleted organizations are read-only.' }, { status: 409 });
  // Not while a move is copying or checking: it reads this connection.
  const open = await openMigration(id);
  if (open && !(open.status === 'cut_over' && !migrationRunning(open.id))) {
    return NextResponse.json({ error: 'A data move for this organization is in progress. Wait for it to finish.' }, { status: 409 });
  }
  try {
    const body = (await request.json().catch(() => null)) as { databaseUrl?: unknown } | null;
    const input = parseDatabaseConfigInput({ mode: 'dedicated', databaseUrl: body?.databaseUrl }, { vault: vaultAvailable(), local: localSecretsAllowed() });
    if (input.mode !== 'dedicated') throw new InfraInputError('Enter the organization’s full database URL.');
    if (sameAsSharedDatabase(input, process.env.DATABASE_URL)) throw new InfraInputError('This is NANTA’s own database. Enter the organization’s database URL.');
    const config = await changeActiveConnection(id, input, auth.viewer.email);
    // Coordinates only — never the password or the URL.
    await auth.audit('Database connection changed', id, {
      host: input.host,
      port: input.port,
      database: input.databaseName,
      user: input.username,
      tlsMode: input.tlsMode,
      version: config.version
    });
    return NextResponse.json({ config });
  } catch (error) {
    if (error instanceof InfraInputError || error instanceof SecretUnavailableError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof Error && /INFRA_SECRETS_KEY/.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
