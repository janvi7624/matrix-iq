// Creates an organization exactly as the platform's "Add organization" does
// (lib/platform/createOrganization.ts): the organization row, its built-in
// roles, default departments, module config, company settings and the first
// Org Super Admin (temporary password, must change it at first sign-in).
//
// Used by seeders that need their organization to exist (e.g.
// db/seeders/20261226100000-arcedior-demo-data.js), which call:
//
//   NEW_ORG_JSON='{"name":"...","slug":"...","plan":"business",...}' npx --yes tsx scripts/create-organization.ts
//
// NEW_ORG_JSON takes the fields of the "Add organization" form: name,
// legalName, slug, plan, trialDays, gstin, address, contactPhone, adminName,
// adminEmail, adminUsername. It connects to DATABASE_URL (loaded from
// .env.local by db/config/config.js unless already set in the environment).
//
// Prints the admin's username and temporary password once. The admin user's
// "account created" email goes out the same way it does from the platform.
//
// The explicit sequelize.close() is load-bearing (see scripts/ci-seed-roles.ts):
// the pool's min connections otherwise keep the process alive forever.
import { sequelize } from '../lib/db';
import { createOrganization, validateNewOrganization } from '../lib/platform/createOrganization';
import { dedicatedDatabasesEnabled, ensureRoutingSnapshot } from '../lib/infrastructure/databaseRouter';

async function main() {
  // With DEDICATED_DATABASES on, every org-scoped query goes through the
  // database router, which refuses ("Database routing is not ready yet")
  // until its snapshot of dedicated databases has loaded. The server loads it
  // at start-up (instrumentation.ts); a script has to do the same.
  if (dedicatedDatabasesEnabled()) await ensureRoutingSnapshot();
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(process.env.NEW_ORG_JSON || '');
  } catch {
    throw new Error('NEW_ORG_JSON is missing or not valid JSON.');
  }
  const input = validateNewOrganization(raw);
  const result = await createOrganization(input, { id: null, email: 'seed-script', ip: '' });
  console.log(`Created organization "${input.name}" (${result.id}).`);
  console.log(`  Login:              ${result.loginUrl}`);
  console.log(`  Admin username:     ${result.adminUsername}`);
  console.log(`  Temporary password: ${result.tempPassword}  (must be changed at first sign-in)`);
}

main()
  .then(async () => {
    await sequelize.close();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('create-organization:', err instanceof Error ? err.message : err);
    await sequelize.close().catch(() => {});
    process.exit(1);
  });
