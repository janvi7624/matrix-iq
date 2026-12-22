// CI-only: a freshly-migrated database has an empty roles table (migrations
// create schema, not seed data). The app normally seeds built-in roles
// lazily on first access via lib/roleStore.ts's listRoles(), but nothing in
// this workflow triggers that before Playwright's fixtures try to look up
// roles by key directly — so every fixture-creating E2E test failed with
// "No role with key ... exists". Calling listRoles() once here seeds them.
//
// The explicit sequelize.close() is load-bearing, not tidiness. db/config/
// config.js sets `pool.min: 2`: a min is a FLOOR that generic-pool never
// reaps, so two open sockets keep Node's event loop alive and this script
// runs to completion and then hangs forever — in CI, until the job times
// out ~an hour later, with "Seeded/verified 14 roles." as the last line.
// Closing the pool is what lets the process exit. Any other plain node/tsx
// script in this repo that touches the database needs the same.
import { listRoles } from '../lib/roleStore';
import { sequelize } from '../lib/db';

async function main() {
  const roles = await listRoles();
  console.log(`Seeded/verified ${roles.length} roles.`);
}

main()
  .then(async () => {
    await sequelize.close();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('Role seed failed:', err);
    await sequelize.close().catch(() => {});
    process.exit(1);
  });
