import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { openMigration } from '@/lib/infrastructure/migration/migrationStore';
import { findOrganization } from '@/lib/platform/store';
import { getDatabaseConfig, listHealthChecks, saveDatabaseConfig } from '@/lib/infrastructure/databaseConfigStore';
import { InfraInputError, parseDatabaseConfigInput, sameAsSharedDatabase } from '@/lib/infrastructure/databaseConfigRules';
import { SecretUnavailableError } from '@/lib/infrastructure/secrets';
import { localSecretsAllowed } from '@/lib/infrastructure/secretBox';
import { vaultAvailable } from '@/lib/infrastructure/secrets';
import { dedicatedDatabasesEnabled } from '@/lib/infrastructure/databaseRouter';
import { EXPECTED_SCHEMA_VERSION } from '@/lib/infrastructure/schemaVersion';
import { ALLOWED_DATABASE_PORTS } from '@/lib/infrastructure/targetGuard';

// One organization's database configuration (docs/enterprise-saas-audit.md
// §4). GET never returns a secret: only what kind of reference is set (and,
// for env:, the variable's NAME). An own database is given as one URL: it
// is split here, its password encrypted into the vault, and the URL itself
// never stored, logged or returned.

async function load(id: string) {
  const [config, checks] = await Promise.all([getDatabaseConfig(id), listHealthChecks(id)]);
  return {
    config,
    checks,
    expectedSchemaVersion: EXPECTED_SCHEMA_VERSION,
    routingEnabled: dedicatedDatabasesEnabled(),
    localSecretsAllowed: localSecretsAllowed(),
    vaultAvailable: vaultAvailable(),
    allowedPorts: ALLOWED_DATABASE_PORTS
  };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'viewInfrastructure');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isUuid(id) || !(await findOrganization(id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(await load(id));
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageInfrastructure', { stepUp: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const org = isUuid(id) ? await findOrganization(id) : null;
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'Deleted organizations are read-only.' }, { status: 409 });
  // A migration copies to this exact configuration; it can't change underneath it.
  if (await openMigration(id)) return NextResponse.json({ error: 'A data migration for this organization is open. Finish, roll back or abort it first.' }, { status: 409 });
  try {
    const input = parseDatabaseConfigInput(await request.json().catch(() => null), { vault: vaultAvailable(), local: localSecretsAllowed() });
    if (input.mode === 'dedicated' && sameAsSharedDatabase(input, process.env.DATABASE_URL)) {
      throw new InfraInputError('This is NANTA’s own database. Enter the organization’s database URL.');
    }
    const saved = await saveDatabaseConfig(id, input, auth.viewer.email);
    // Audit: coordinates and the KIND of secret change — never its value.
    await auth.audit('Database configuration saved', id, {
      mode: input.mode,
      provider: input.provider,
      host: input.host,
      port: input.port,
      database: input.databaseName,
      user: input.username,
      tlsMode: input.tlsMode,
      allowPrivateNetwork: input.allowPrivateNetwork,
      secretChanged: input.secret.kind !== 'keep',
      secretKind: input.secret.kind === 'keep' ? null : input.secret.kind,
      version: saved.version,
      status: saved.status
    });
    return NextResponse.json(await load(id));
  } catch (error) {
    if (error instanceof InfraInputError || error instanceof SecretUnavailableError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof Error && /INFRA_SECRETS_KEY/.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
