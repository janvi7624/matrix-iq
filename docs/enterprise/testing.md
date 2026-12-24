# Automated tests

The enterprise work is covered by Vitest unit tests in `tests/unit/`, plus three opt-in real-database tests. Run them from the repository root:

```bash
npx vitest run                                   # everything
npx vitest run tests/unit/databaseRouter.test.ts # one file
```

On Windows, run from the drive path in its canonical upper case (`F:\matrix-iq`, not `f:\matrix-iq`). From the lower-case path, every file fails to load.

**Unit tests never touch a real database.** `tests/setup/noLiveDatabase.ts` (a Vitest `setupFiles` entry) points `DATABASE_URL` at a closed local port before any test file loads, and a test checks that it does. Database behaviour is tested against in-memory fakes. Those fakes don't enforce `CHECK` constraints, so `schemaConstraints.test.ts` checks the constraints against the code's values separately.

## Test files by area

| Area | Files |
|---|---|
| Tenant isolation and scoping | `tenantHooks`, `tenantScoping`, `tenantFailClosed`, `rawSqlOrgScope`, `tenantIsolation.db` (opt-in) |
| Entitlements | `entitlementRules`, `entitlementEnforcement`, `moduleCatalog` |
| Customizations | `customizationRules`, `customizationIsolation` |
| Billing | `invoiceRules`, `infraBillingRules`, `infraBillingGenerate` |
| Database routing and secrets | `databaseRouter`, `infrastructure`, `dedicatedDatabase.db` (opt-in) |
| Migration engine | `dbMigration`, `dbMigrationRunner`, `dbMigrationRoundTrip.db`, `migrationControlPlane.db` and `migrationFullFlow.db` (opt-in) |
| Storage | `orgStorage` |
| Organization dashboard | `orgInfrastructure`, `changeRequestStore` |
| Security | `securityHardening` (audit chain, step-up, revocation, TLS, CSP), `ssrfAndCredentialLeak`, `rateLimits` (shared rate limits and lockouts), `rateLimits.db` (opt-in) |
| Brief traceability | `briefRequirements`, `briefPlatformAndJobs` |
| Schema constraints | `schemaConstraints`, `modelRegistration` (column check opt-in) |
| Performance | `performanceBudget` (entitlements, SSRF guard, write guard, routing, audit chain and revenue, each under a time budget) |
| Docs | `enterpriseDocs` (these documents against the code) |
| Existing features | Every other file in `tests/unit/`. They pass unchanged, and two were updated for per-organization jobs (`dailyReportAutoSweep`, `metaWebhookRoute`). |

## The brief's 20 required tests

`tests/unit/briefRequirements.test.ts` maps each requirement to the test(s) that prove it. It fails if any of them is renamed or deleted.

| # | Requirement | Proved by |
|---|---|---|
| 1 | Org A cannot access Org B data | `tenantHooks` "filters a find by the running organization"; `tenantIsolation.db` (opt-in) |
| 2 | Shared database scoping | `tenantScoping` "adds the org as the whole where" |
| 3 | Dedicated database routing | `databaseRouter` "routes an active dedicated organization" |
| 4 | Org A cannot reach Org B's database | `databaseRouter` "never trusts a client-made header" |
| 5 | Invalid database configuration fails securely | `databaseRouter` "refuses an active database whose schema is behind" |
| 6 | Failed connections expose no credentials | `ssrfAndCredentialLeak` "a failed connection test reports, logs and returns no password" |
| 7 | Disabled modules blocked at the API | `entitlementEnforcement` "refuses an API call into a module" |
| 8 | Plan changes update entitlements | `entitlementRules` "a plan gives exactly its modules" |
| 9 | Per-module overrides | `entitlementRules` "add-ons and assigned grants add modules outside the plan" |
| 10 | Expired modules inaccessible | `entitlementRules` "expired, not-yet-started and revoked grants give nothing" |
| 11 | Org Super Admin cannot reach Platform administration | `briefPlatformAndJobs`, through the real `proxy.ts` and route check |
| 12 | Custom modules stay organization-isolated | `entitlementRules` "a custom module built for organization A never reaches organization B" |
| 13 | One-time charges never recur | `invoiceRules` "the ₹35,000 development fee is not on it", "the subscription generator has no input through which a one-time fee could enter" |
| 14 | Migration preserves data integrity | `dbMigrationRunner` "copies, verifies, cuts over and rolls back" |
| 15 | Failed migration supports rollback | `dbMigrationRunner` "a failed copy removes what it wrote", "a failed rollback stays locked" |
| 16 | AWS role assumption uses the right organization's configuration | **Adapted:** no STS is built (AWS is limited to S3). `orgStorage` "every request names the bucket owner". |
| 17 | File access stays tenant-isolated | `orgStorage` "another organization's key is never fetched…"; `customizationIsolation` "getFile never serves one" |
| 18 | Background jobs use the right tenant database | `briefPlatformAndJobs`, through the real job runner and database router |
| 19 | Platform audit records sensitive changes | `securityHardening` "chains every entry under a lock…"; `infraBillingGenerate` "PUT validates, saves at the expected version and audits" |
| 20 | Existing functionality still works | The whole suite |

## Mutation checks

In each phase, key checks were broken one at a time to confirm a test fails: Phase 8, 16 of 16 caught; Phase 9, 14 of 14. The checks broken and the results are in the audit doc's phase sections ([§16](../enterprise-saas-audit.md), [§17](../enterprise-saas-audit.md)). Where a mutation survived at first, the tests were tightened until it was caught.

## Opt-in real-database tests

Each runs only when its own variable is set, and none may point at the app's database.

| File | Variable | What it proves |
|---|---|---|
| `tenantIsolation.db.test.ts` | `TEST_DATABASE_URL` (the name must contain "test"; migrated first) | Two organizations on real Postgres: stamping, list and lookup isolation, update and delete isolation, per-organization unique keys, fail-closed with no organization |
| `rateLimits.db.test.ts` | `TEST_DATABASE_URL` | Real advisory locks: 20 parallel attempts get exactly the limit, keys in opposite orders don't deadlock, release and pruning work, and the CHECK refuses a raw key |
| `migrationControlPlane.db.test.ts` | `TEST_DATABASE_URL` (migrated) | The migration store's real SQL and the runner's control-plane transactions, with no mocks: create, step updates (jsonb, bigint), logs, one open move per organization, an unknown status refused, `cutOver` (configuration active and version + 1, cut-over record, 14-day window, read-only lock, in one transaction), and the lock cleared |
| `modelRegistration.test.ts` (column check) | `TEST_DATABASE_URL` | Every model's columns exist in the migrated schema |
| `dedicatedDatabase.db.test.ts` | `TEST_DEDICATED_DATABASE_URL` (migrated first), plus `INFRA_ALLOW_LOCAL_TARGETS=1` | A second Postgres serves as a dedicated database through the router, and its password never appears in the connection config |
| `migrationFullFlow.db.test.ts` | `TEST_DATABASE_URL` and `TEST_DEDICATED_DATABASE_URL` (two different databases, both migrated), plus `INFRA_ALLOW_LOCAL_TARGETS=1` | The whole move with the production runner and dependencies, no mocks: `startMigration` validates the dedicated database against the real schema, copies and verifies every table; the organization's writes are refused while it moves; `cutOver` routes its reads and writes to the dedicated database and refuses writes to the shared copy; a completed rollback copies the changes home, verifies them, empties the dedicated database and unlocks; a second move is aborted cleanly |
| `dbMigrationRoundTrip.db.test.ts` | `TEST_MIGRATION_DATABASE_URL` (a scratch database; it drops and recreates two schemas in it) | A seeded organization goes shared → dedicated → changed → back to shared, with every table's row count and checksum matching at each step. |

To migrate a test database (PowerShell, from `F:\matrix-iq`), point `DATABASE_URL` at it **for that command only**:

```powershell
$env:DATABASE_URL = '<test url>'; npx sequelize-cli db:migrate
Remove-Item Env:DATABASE_URL
$env:TEST_DATABASE_URL = '<test url>'
npx vitest run tests/unit/tenantIsolation.db.test.ts tests/unit/modelRegistration.test.ts
```

Each file's header comment has its exact steps.

<a id="what-has-not-run"></a>
## What has not run

Be clear about these before relying on the features they cover:

- **The opt-in real-database tests above have not run yet.** No disposable Postgres was available while this work was done. They now run in CI on every push (see below), so the first push will be their first run. Until it passes, Postgres behaviour (constraints, triggers, foreign-key order, checksums) is proved only by in-memory fakes and the SQL text. A real defect of exactly this kind, a CHECK constraint refusing vault references, was found by reading and fixed in migration `20261225100000`.
- **No real AWS bucket** has been used: S3 calls are tested against a fake client.
- **No browser:** the Platform and organization screens have been type-checked and linted, not clicked through.
- **No real authenticator app:** TOTP is tested with generated codes.

### In CI

`.github/workflows/ci.yml` runs all of them on every push and pull request, against the workflow's own Postgres 16 service:

1. `scripts/ci-create-test-databases.js` creates `matrixiq_test`, `matrixiq_dedicated_test` and `matrixiq_roundtrip_test`. It refuses any host that isn't local, and any database whose name lacks "test".
2. The first two are migrated with `npm run db:migrate`.
3. The job sets the three `TEST_*` variables, and the Vitest step adds `INFRA_ALLOW_LOCAL_TARGETS=1`, so `npm test` runs them with everything else.

They gate the build like any other test. Expect the first run to surface issues the in-memory fakes can't.
