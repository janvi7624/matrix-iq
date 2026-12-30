# MatrixIQ Enterprise SaaS transformation: Phase 1 audit and plan

Status: **draft for approval**. No application code was changed for this report.
Date: 2026-12-17. Scope: the brief "Dynamic Platform Management, Custom Modules, Dedicated
Databases & External Cloud Infrastructure".

It builds on `docs/platform-multi-tenancy-design.md` (the shared-DB design, mostly built)
and `docs/saas-platform-stages.md`.

---

## 1. Corrections to the brief

| Brief says | Codebase reality | Consequence |
|---|---|---|
| "Inspect the Prisma schema" | **Sequelize 6** + `sequelize-cli` migrations (`db/models`, 104 models; `db/migrations`, 178 files). Platform tables are raw SQL with no models. | All schema work is Sequelize migrations in the existing style. No Prisma is introduced. |
| "Automatic tenant query scoping" is active | It exists (`lib/tenant/scoping.ts`), but the default mode is **`observe`**. In that mode a query with no org context is **logged and runs unfiltered**. | Enforce mode becomes a hard prerequisite for dedicated databases (§4). |
| "Module-level access" by plan | Plans are **not enforced anywhere**. Access comes from the per-org `module_config` rows plus role and department rules. The plan module list is used only for billing. | The entitlement engine is new work. It is not a refactor. |
| Platform hosting | A single standalone Node process on Hostinger (`DEPLOYMENT.md`), with in-process timers (`instrumentation.ts`). | It limits private networking, VPN and on-prem connectivity, and the AWS identity (§6). |

---

## 2. Current architecture: findings

### 2.1 Tenancy (shared DB)

- **One global Sequelize instance**, cached on `globalThis`:
  - Loaded in `lib/db.ts:22`.
  - Constructed in `db/models/index.js:137`.
  - About **245 files** import `db` or `sequelize` from it. About 9 files import `db/models` directly.
- `organizations` is the tenancy root. Every table except `organizations`, `SequelizeMeta` and
  `festivals` has `organization_id NOT NULL` (migration `20261205100000`). Unique keys are
  per org (`20261205120000`).
- Scoping hooks (`lib/tenant/scoping.ts:117-131`) cover find, count, bulk update, bulk
  destroy, restore, create, bulkCreate and upsert. The org is resolved from:
  1. `runAsOrg` / `runUnscoped` (AsyncLocalStorage, `lib/tenant/context.ts`).
  2. Otherwise the request cookie: `requestOrgId()` reads `users.organization_id`, cached per
     request.
- Raw SQL: about **93 `sequelize.query` calls in 39 files**. They are expected to call
  `sqlOrgId()` and filter by hand. Most do.
- Jobs: `forEachJobOrganization` (`lib/tenant/jobs.ts`) runs each active org in `runAsOrg`,
  sequentially, with failures isolated. All four `/api/cron/*` routes and the in-process sweep
  use it.
- Platform panel: separate cookie, separate host and TOTP (`lib/platform/session.ts`,
  `totp.ts`). `proxy.ts` keeps org sessions out of `/platform`. **This boundary is sound.**

### 2.2 Modules, plans, entitlements

- **`module_config`** (per org) drives the nav: key, href, section, enabled,
  visibleToRoles and visibleToDepartments.
  - `isModuleAccessAllowed` (`lib/moduleConfigStore.ts:1109`) is the real access check.
  - `listVisibleModules` (`:1023`) builds the sidebar.
- **Roles**: `roles.permissions.modules[key][action]` is checked by `isModuleActionAllowed`
  (`lib/permissions.ts:64`).
- **Plans**:
  - The `platform_plans` table has a jsonb `modules` column, seeded from the hard-coded
    `lib/plans.ts` (`STARTER_MODULES`, `GROWTH_MODULES` and `BUSINESS_MODULES`).
  - An org's plan, custom plan and add-ons live inside **`organizations.profile` jsonb**.
- **The plan `ModuleKey`s (19, e.g. `fieldOps`, `expenses`) do not map to the
  `module_config` keys (e.g. `site-visits`, `tms-projects`).** No translation exists.
- **Feature flags** (`platform_feature_flags`): `isFeatureEnabled` has **no callers**.
- **API enforcement:**
  - 447 route files in total. About 246 call `getViewerContext()`, which checks session, org
    status and partner, but **no module**.
  - About **123** routes check a module, directly or through a wrapper.
  - About **324 have no module check at all**. That includes all of leads, quotations,
    accounts, reimbursement, site-visits, general-tasks, travel and support.
- **Pages:** only 42 of 140 `page.tsx` files have a server-side module guard. The client gate
  `ModuleAccessGate` covers department limits only.
- **Jobs** never check module enablement.
- **"Custom modules" already exist.** They are an org-admin **no-code record builder**
  (`custom_modules`, `custom_module_fields`, `custom_module_records`, keys `custom:<key>`).
  That is a different thing from the brief's "custom module developed by NANTA for a client".
  Both must coexist, so naming matters (§5.3).

### 2.3 Storage

- `lib/fileStorage.ts` has two backends:
  - `database` (the `file_objects` table, raw SQL). This is the default.
  - `s3` (`FILE_STORAGE=s3`, static env credentials).
- Keys are `orgs/<orgId>/…`. Legacy unprefixed keys belong to NANTA.
- Reads check the org on both backends.
- **Downloads are proxied through authenticated routes.** There are no public or presigned
  URLs. This is already the safer model.
- 11 call sites: 3 `putFile`, 4 `getFile`, 4 `filesExist`.
- Supabase storage is retired; the package is used only by one restore script.

### 2.4 Security gaps found (exist today, independent of the new features)

| # | Severity | Finding | Location |
|---|---|---|---|
| S1 | **High** | In `observe` mode (the default and the `.env.example` value), a tenant query with no context runs **unfiltered across all orgs** | `lib/tenant/scoping.ts:62-70`, `context.ts:75` |
| S2 | **High** | Raw SQL with **no org filter** returns other orgs' daily-report entries for any record id | `lib/dailyReportLinkLog.ts:27-44` |
| S3 | **High** | The Meta webhook runs with no org context: config resolves to NANTA and ingested leads are stamped NANTA | `app/api/integrations/meta/webhook/route.ts`, `lib/metaIntegrationConfigStore.ts:46` |
| S4 | Medium | Silent fallbacks to NANTA when the org is unknown: `requestOrgId` (token without orgId), `sqlOrgId`, `configOrgId`, `moduleOrgId`. Fail-open, where the brief requires fail-closed | `lib/tenant/requestOrg.ts:30`, `scoping.ts:153`, `configOrg.ts`, `moduleConfigStore.ts:40` |
| S5 | Medium | About 324 API routes and 98 pages have no module gate. A disabled module is hidden in the nav, but its APIs still answer | §2.2 |
| S6 | Medium | Postgres TLS uses `rejectUnauthorized: false`: encrypted, but the server certificate is not verified | `db/config/config.js:47` |
| S7 | Low | `salesAchievement` raw SQL is unscoped. The model load that follows re-filters it, so there is no leak, but it scans every org | `lib/salesAchievement.ts:132` |
| S8 | Low | `literal()` interpolates `userId`. The value comes from the session (a UUID), so it is not exploitable today, but the pattern is unsafe | `lib/travelScheduleStore.ts:198` |
| S9 | Low | `rawSqlOrgScope.test.ts` checks a fixed list of 14 files. New raw SQL (S2, asset store, acquisition) is not covered | `tests/unit/rawSqlOrgScope.test.ts:21` |
| S10 | Low | The sweep schedule is read outside any org context, so every org runs on NANTA's times | `lib/dailyReportAutoSweep.ts:228` |
| S11 | Low | No Content-Security-Policy header | `next.config.ts` |

### 2.5 Baseline

- 208 vitest files and 9 Playwright specs.
- The isolation tests are unit-level, against pure logic or static checks. **No test runs two
  orgs against a real database.**
- Baseline on 2026-12-17: **208 files, 3,043 tests, all passing** (`npx vitest run`, from
  `F:\matrix-iq`).

---

## 3. Target architecture (overview)

```
                    ┌──────────────── Control plane (shared NANTA Postgres) ────────────────┐
 request ─▶ proxy ─▶│ organizations · platform_* · module master · entitlements ·           │
 (no DB)            │ infra configs (secret REFERENCES only) · migrations · audit            │
                    └───────────────┬────────────────────────────────────────────────────────┘
                                    │ lib/infrastructure/databaseRouter.ts (orgId → bundle)
              ┌─────────────────────┼───────────────────────┬──────────────────────────┐
        shared tenant DB      dedicated (NANTA AWS)    customer RDS/Aurora      on-prem (via connector)
   (today's DB, org_id scoped)   same schema, org_id kept, hooks still enforced
```

Principles:
1. **Extend, don't replace.** `module_config`, role permissions, `getViewerContext`,
   `forEachJobOrganization`, `fileStorage` and `platform_plans` all stay. New layers sit in
   front of them.
2. **One schema everywhere.** Dedicated databases run the same migrations and **keep
   `organization_id`**. Scoping hooks stay on, as defense in depth, and a copy is a plain
   `WHERE organization_id = X`.
3. **Fail closed.** No org context, or a missing or invalid infrastructure config, means an
   error, never a fallback to NANTA or the shared DB.
4. **Secrets never in ordinary columns.** The DB stores `secret_ref`. Values sit behind a
   `SecretsProvider`.

---

## 4. Dedicated databases: the critical design problem

Every call site uses `db.Model…` and `sequelize…` from one global instance. Rewriting about
1,100 call sites is not realistic.

**Proposal:** `db` and `sequelize` become **context-resolving proxies**.

1. Refactor `db/models/index.js` into `createModelBundle(sequelize)`. It defines all models
   and associations and installs the scoping and delete-audit hooks. The existing export
   becomes `createModelBundle(sharedSequelize)`, so nothing changes for the shared DB.
2. `lib/infrastructure/databaseRouter.ts`:
   - Read the org from tenant context, then its `organization_database_configs` row from the
     control plane (cached, versioned).
   - Get a bundle from a **bounded LRU pool registry**:
     - Small per-bundle pools (e.g. max 3–5).
     - A global connection budget.
     - Idle eviction calls `sequelize.close()`.
   - Health state with a circuit breaker.
3. `lib/db.ts` exports `db` and `sequelize` as `Proxy` objects that resolve the bundle on
   every property access. **Call sites do not change.**
   - Transactions work, because they are opened on the resolved instance inside the same
     context.
4. Control-plane access (`organizations`, `platform_*`, infra tables) goes through an
   explicit `controlPlane` handle, never the router.

**Blockers to fix first:**
- S1/S4: enforce mode and no NANTA fallbacks. Otherwise a query with no context would land
  in the shared DB, which is exactly the cross-database leak the brief forbids.
- `requestOrgId` reads `users` from the shared DB. Dedicated orgs keep their users in their
  own DB, so the org must come from the **verified session claim plus the host org**. Both
  are already checked in `proxy.ts`. Legacy tokens without an org claim are rejected.
- Login: the host decides the org (`lib/tenant/hostOrg.ts`), so login can route before
  looking up the username. This already works.
- Platform screens that run SQL across orgs (user counts in `lib/platform/store.ts`, and
  `usage.ts`) must read from **usage snapshots** gathered per org by a job, not live joins.
- Migrations: add a programmatic runner (Umzug, which `sequelize-cli` already uses) that
  migrates each dedicated DB. The router **refuses to route** to a DB whose `SequelizeMeta` is
  behind the app's expected version.

**Shared → dedicated migration:**
1. Org status `migrating`: writes return 423, jobs skip the org, a banner is shown.
2. Validate the target: TLS, permissions, empty or compatible schema.
3. Run migrations on the target.
4. Copy each tenant table in FK order with `WHERE organization_id = X`. File objects are
   included.
5. Verify: per-table row counts and ordered checksums.
6. Cut over: bump the config version and invalidate the router cache.
7. Mark the source rows read-only. They are kept for a rollback window.
8. Rollback means flipping the version back. If writes happened after cutover, a reverse copy
   is needed first.

All steps are recorded in `database_migrations` and `database_migration_logs`.

**One active database per org** is guaranteed in three ways:
- There is a single routing row per org.
- The write lock during migration.
- After cutover, the router refuses the shared DB for that org, and the source rows are
  flagged.

---

## 5. Data model additions (Sequelize migrations; global and control-plane unless noted)

### 5.1 Module engine (Phase 2)

- `platform_modules` (Module Master):
  - Identity and lifecycle: id, key (unique), name, description, category, version,
    `status` (draft|active|deprecated|archived), `tier` (standard|premium|custom).
  - `availability` (platform|shared|org_specific), `owner_organization_id` (custom modules).
  - Pricing: monthly price, pricing jsonb.
  - `nav_keys` jsonb: the `module_config` keys it unlocks. **This bridges the key mismatch.**
  - `route_prefixes` jsonb: the API and page prefixes it guards.
  - `job_keys` jsonb, timestamps.
- `platform_module_dependencies` (module_id, depends_on_id).
- `platform_module_versions` and `platform_module_releases` (release management, deploy
  tracking).
- `platform_plan_modules` (plan_id, module_id, limits jsonb). Replaces
  `platform_plans.modules` jsonb. The column is kept, read-only, for rollback.
- `platform_plans`: add `status` (active|archived), `billing_intervals`, `user_limit`,
  `storage_limit_gb`, `api_limits` jsonb and `trial_enabled`.
- `organization_subscriptions` (org, plan, interval, seats, status, period, price). Moves
  plan data out of `profile` jsonb, with a backfill.
- `organization_module_entitlements`:
  - org, module.
  - `source` (plan|addon|assigned|custom|promo|restriction), `effect` (grant|deny).
  - `starts_at`, `expires_at`, `price_override`, reason, granted_by.
  - Index (org, module).
- **`lib/entitlements.ts`**: `resolveEntitlements(orgId)` merges plan + add-ons + assigned +
  custom + promo, then applies restrictions, dependencies, expiry and module status. Cached
  per org, and invalidated by platform writes.

**Enforcement wiring:**
- `isModuleAccessAllowed` and `listVisibleModules` get an entitlement check as **step 0**.
  That covers the nav, the 123 gated routes and the 42 guarded pages at once.
- For the 324 ungated routes: `proxy.ts` (no DB) forwards the pathname in a request header.
  `getViewerContext()`, which 246 routes already await, maps it through
  `platform_modules.route_prefixes` and denies non-entitled modules with
  `403 {code:'module_not_entitled'}`.
  - It ships in **observe mode first** (log only), then enforce, the same rollout that tenant
    scoping used.
  - The remaining routes without `getViewerContext` are listed and fixed by hand.
- `forEachJobOrganization(label, job, { module })` skips orgs that are not entitled.
- Feature flags get wired into the same resolver, or are retired.

### 5.2 Customization management (Phase 3)

- `customization_requests`:
  - org, title, scope, spec.
  - `status` (REQUESTED…COMPLETED, as in the brief), estimate, `one_time_fee`,
    `recurring_fee` (default 0), `maintenance_fee` (default 0), discount, GST, eta.
  - assignees jsonb, `resulting_module_id`.
- `customization_milestones` (amount, due, status, invoice_id).
- `customization_status_history` and `customization_comments` (internal or client-visible).
- Attachments: `fileStorage` under a `platform/` prefix.
- **Billing**: generalize `platform_invoices` with `kind`
  (subscription|addon|customization|infrastructure|maintenance) and add
  `platform_invoice_lines`, `platform_payments` (bank|upi|cheque|cash, reference, proof,
  verified_by) and `platform_gst_settings`. A one-time line is never copied into the
  recurring invoice generator; a test covers this.

### 5.3 Naming of the two kinds of custom module

The existing org-level record builder (`custom_modules`) keeps its name and behaviour. A
NANTA-built client module is a **`platform_modules` row with `tier='custom'`**, shipped as
reviewed application code behind its `key`. No uploaded or executed client code is accepted.

### 5.4 Infrastructure (Phases 4–6)

- `infrastructure_providers` (aws|customer_managed|on_prem; extensible).
- `organization_infrastructure` (org, deployment mode shared|dedicated, provider, status,
  config version).
- `organization_database_configs`:
  - provider, host, port, dbname, username.
  - `auth_method` (password|rds_iam), `secret_ref`, TLS mode, `ca_cert_ref`.
  - pool limits, timeouts, `schema_version`, status, version.
- `organization_storage_configs`: mode (shared|dedicated_nanta|customer_s3|private), bucket,
  region, prefix, `kms_key_arn`, `role_arn`, `external_id_ref`, status.
- `infrastructure_credential_refs`: provider, ref, rotated_at, rotation history.
- `infrastructure_health_checks`.
- `organization_backups`.
- `database_migrations` and `database_migration_logs`.
- `infrastructure_change_requests`: org-submitted, platform-approved, with a two-person
  approval option.
- Audit: reuse **`platform_audit_logs`**. Add `prev_hash` and `hash` for tamper evidence, and
  categories. No parallel audit table.

---

## 6. External infrastructure: constraints that need your decision

1. **Secrets manager.** None exists today. Options:
   - **(a) AWS Secrets Manager.** Needs a NANTA AWS account and credentials for the app.
   - **(b) KMS envelope encryption**, with ciphertext in a dedicated table and the key held in
     KMS.
   - **(c)** For dev and test only: an env-keyed AES-GCM provider. It is refused in production.

   **Recommended: (a)**, with (c) for local and test.
2. **AWS identity for AssumeRole.** STS AssumeRole with ExternalId needs a NANTA principal.
   Hostinger has no instance role, so a NANTA IAM user's keys would sit in env, scoped only to
   `sts:AssumeRole`. Running the app on EC2 or ECS would avoid that.
3. **Private networking and on-prem.** A Hostinger process cannot join a customer VPC or VPN.
   Options:
   - Public RDS endpoints locked to a static egress IP, with TLS and certificate verification.
   - Moving the app to AWS (VPC peering, PrivateLink).
   - For on-prem, a **customer-side connector**: an outbound mTLS tunnel to a NANTA relay.
     That is a separate deployable service and **out of this repo's current deploy model**.

   I will build the interfaces, config, validation and setup wizard. **I will not claim any
   live AWS or on-prem connection works until it has been tested against real resources.**
4. **SSRF controls for connection targets:**
   - Resolve DNS, then reject loopback, link-local (`169.254.0.0/16`, including metadata),
     RFC1918 and ULA addresses, unless the provider is `on_prem` through the connector.
   - Pin the resolved IP for the connect, to defeat rebinding.
   - Allow-list the ports.
   - Validation runs only from platform-admin actions or approved org requests, and is rate
     limited.

---

## 7. Risks

| Risk | Mitigation |
|---|---|
| The `db` Proxy refactor touches every query path | Behaviour is identical for the shared DB. The full regression suite runs before and after. A feature flag routes nothing but the shared DB until Phase 4 is signed off. |
| Turning on enforce mode surfaces unscoped paths in production | Collect observe-mode logs first and fix every call site. Then enforce on staging, then in production. |
| Route→module mapping blocks legitimate pages | Observe mode first. The mapping lives in the Module Master and can be edited without a deploy. |
| Connection exhaustion in a single Node process | Per-bundle caps, a global budget, LRU eviction and a circuit breaker. |
| A failed migration or dual write | Write lock, versioned routing, checksums, a source retention window and rollback. |
| The Hostinger deploy model limits private networking | Decision §6.3. |
| Scale of the work: this is several months of engineering | Phases ship independently, each with a gate. |

---

## 8. Phased plan (revised to fit the codebase)

| Phase | Scope | Exit gate |
|---|---|---|
| **0 – Hardening (new)** | Fix S1–S4 and S9: per-route org context for the Meta webhook, scope `dailyReportLinkLog`, remove the NANTA fallbacks, make the raw-SQL test scan every file, move the scheduler to per-org config. Prepare `TENANT_SCOPING=enforce`. Add a two-org **real-database** isolation test harness. | Isolation tests green; observe logs clean on staging |
| **2 – Module engine** | §5.1 tables and backfill from `lib/plans.ts` and `profile` jsonb; `lib/entitlements.ts`; step-0 check; route-prefix gate (observe → enforce); job gating; Platform UI (Module Master, plan editor with duplicate and archive, org entitlements tab with expiry and overrides) | Starter org blocked from non-entitled APIs, pages and jobs; NANTA unchanged |
| **3 – Customizations + billing** | §5.2; invoice kinds and lines; offline payments; GST; customization UI and timeline | One-time fees never recur (test) |
| **4 – Infra abstraction** | `createModelBundle`, `databaseRouter`, `db` Proxy, control-plane handle, pool registry, SecretsProvider, health checks, programmatic migrations; platform usage moved to snapshots | Shared DB unchanged; a second **local** Postgres works as a dedicated DB in tests |
| **5 – AWS / external** | STS AssumeRole + ExternalId, RDS / Aurora / custom Postgres, S3 per-org storage routing, KMS, IAM validation, SSRF guard, 10-step wizard; on-prem connector **design** | Verified against a real AWS sandbox (needs your account) |
| **6 – Migration system** | §4 migration workflow, rollback, audit | Round-trip migration of a seeded org with matching checksums |
| **7 – Org infra dashboard** | `/settings/infrastructure`, masked status, change requests, secure credential submission | — |
| **8 – Billing / analytics** | Infrastructure charges (included / add-on / usage / separate), revenue reports | — |
| **9 – Security and tests** | All 20 tests from the brief, SSRF and credential-leak tests, CSP, TLS verification (S6), hash-chained audit | — |

Each phase ships as its own PR with migrations that have a working `down`, and reports actual
test results.

---

## 9. Phase 0 status (2026-12-17)

| Item | State |
|---|---|
| S2 `dailyReportLinkLog` raw SQL | **Fixed.** Filters by `organization_id` on every table. |
| S3 Meta webhook | **Fixed.** Every write runs in the owning org (`lib/metaWebhookOrg.ts`). Events for a page other than the configured one are dropped. |
| S4 NANTA fallbacks | **Fixed** in `configOrgId` (also used by module config), `memoCache` keys, `getCurrentOrgBranding` and `requestOrgId`. Behaviour by mode: **enforce** throws or returns no org; **observe** keeps NANTA but logs the call site (`[tenant] no organization for …`); **off** is unchanged. |
| S7 `salesAchievement` | **Fixed.** Scoped in SQL. |
| S8 `travelScheduleStore` literal | **Fixed.** Bound `Op.contains`, no interpolation. |
| S9 raw-SQL guard | **Fixed.** Discovers every file. Follows the `select`/`exec` helpers. Fails on unreviewed dynamic SQL. Mutation-checked: the old `dailyReportLinkLog` fails it. |
| S10 sweep schedule | **Fixed.** The timer wakes at the union of every org's configured times, each read in its own org context. |
| Real-database isolation harness | **Written, not yet run.** `tests/unit/tenantIsolation.db.test.ts` runs only when `TEST_DATABASE_URL` is set. It refuses a database whose name lacks "test", or one that is the same database as `DATABASE_URL`. No local Postgres was available. |
| `TENANT_SCOPING=enforce` | **Not switched.** Run observe on staging, collect every `[tenant] unscoped …` and `[tenant] no organization …` log line, fix them, then switch staging and then production to enforce. |
| Not changed | S6 (TLS certificate verification needs the provider's CA bundle) and S11 (CSP). Both are planned for Phase 9. Email usage counting still falls back to NANTA; it is a metric, not data access. |

Unit suite after Phase 0: 209 files passed and 1 skipped (the database harness). 3,069 tests
passed and 6 skipped. `tsc` is clean.

---

## 10. Phase 2 status — dynamic module engine (2026-12-17)

### Built

| Piece | Where |
|---|---|
| Migration: `platform_modules` (Module Master), `organization_module_entitlements`, `platform_plans.archived_at`, NANTA's plan set to `enterprise` when it had none (marked, so `down` only undoes that) | `db/migrations/20261217100000-platform-module-master.js` |
| Default catalogue: the 19 existing plan modules, each with the Module Manager tiles and page/API prefixes it owns; everything else is explicitly core | `lib/moduleCatalog.ts` |
| Resolution rules: plan / custom plan → add-ons → assigned / promo / custom grants → restriction wins → module must be live → org-specific modules only for their owner → dependencies (to a fixed point). Deny by default. | `lib/entitlementRules.ts` |
| Control-plane store: Module Master CRUD (missing defaults seeded, edits never overwritten), grants and restrictions (revoked rows kept), cached resolution invalidated by every plan, billing, module or grant change | `lib/platform/entitlementStore.ts`, `entitlementCache.ts` |
| One entitlement service for every check, `MODULE_ENTITLEMENTS=off\|observe\|enforce` (default observe) | `lib/entitlements.ts` |
| **API gate**: every authenticated API route resolves its session through `getSessionFromRequest`, so a gate registered from `lib/db.ts` covers all of them (about 440 routes, including the roughly 324 that had no module check). `proxy.ts` stays database-free. | `lib/auth.ts`, `lib/db.ts`, `lib/entitlementGate.ts` |
| **Nav and module checks**: step 0 of `isModuleAccessAllowed` and `listVisibleModules`, so page guards, wrappers and the sidebar all agree | `lib/moduleConfigStore.ts` |
| **Client route gate**: pages of non-entitled modules are added to `/api/sidebar` `blockedPaths` (enforce only) | `departmentBlockedPaths` |
| **Jobs**: `forEachJobOrganization(label, job, { module })`. Four cron routes and each of the five in-process sweep jobs are gated separately. | `lib/tenant/jobs.ts`, `lib/dailyReportAutoSweep.ts` |
| Platform UI: **Module Master** (list, create, edit, activate, deprecate, archive, dependencies, routes, pricing, availability, owner org); **Modules tab** per organization (what it has and why, grant or restrict with dates, price and reason, revoke, history); plan editor picks modules from the Module Master; plan **Duplicate** and **Archive / Restore** | `app/platform/modules/*`, `components/platform/ModuleEditor.tsx`, `OrgEntitlementsPanel.tsx`, `PlanActions.tsx` |
| Audit: every module, grant, restriction, revoke, plan duplicate and archive writes `platform_audit_logs` | API routes |
| Tests: catalogue covers every tile, page folder and API folder (a new one fails until classified); resolution rules; each mode; the real request gate with a signed token; jobs skipping organizations | `tests/unit/moduleCatalog.test.ts`, `entitlementRules.test.ts`, `entitlementEnforcement.test.ts` |

### Deliberate differences from §5.1

- **Plan → module assignment stays in `platform_plans.modules` (jsonb)**, not a new `platform_plan_modules` table. It is already editable data, and pricing, billing and costs read it. Per-module limits inside a plan, the only reason for the join table, are deferred.
- **Dependencies** are a jsonb list on the module, not a separate table.
- **Module versions and releases**: `version` is a field. Release history and deployment tracking come with Phase 3 (custom-module delivery).
- **A denied API call answers 401, not 403.** The gate makes the session count as missing, because changing about 440 routes to return a distinct 403 was out of scope. Next's `forbidden()` is experimental, and any route that catches errors would turn it into a 500. The client only signs out on a 401 from the heartbeat, and the heartbeat is core and never gated. In enforce mode, the client route gate keeps people away from these URLs in the first place.
- **Pages**: about 98 pages still have no server-side guard of their own. They are covered by the API gate (no data loads) and the client route gate. A per-page server check is a follow-up.

### Not done yet / needs you

- **Migration not run.** There is no safe database here. Run `npx sequelize-cli db:migrate` on staging. Until it runs, observe mode logs `[entitlements] could not resolve…` once a minute and allows everything; enforce mode would refuse every module.
- **Switching to enforce.** Run observe on staging, then fix every `[entitlements] would deny …` line, either in the plan or in the module's mapping. Then switch staging, then production.
- **Caches are per process** (30 s for entitlements, 60 s for the catalogue), which is correct for today's single Node process. With several instances, a change takes up to 30 s to reach the others.
- **Billing does not yet read grant prices or Module Master add-on prices.** They are recorded and shown, and nothing is charged automatically. That is Phase 3 billing. *(Later: Phase 3 bills priced grants (§11), and Phase 13 bills Module Master list prices as add-ons (§21).)*
- **Plan storage and API limits** are not enforced. They are recorded on plans, as before.
- **The UI has not been viewed in a browser**, per your build-and-check preference. Whole-project `tsc` is clean, and so is lint on the new files.

Unit suite after Phase 2: 212 files passed and 1 skipped (the database harness). 3,109 tests
passed and 6 skipped. `tsc -p tsconfig.json` (whole project) is clean.

---

## 11. Phase 3 status — customizations and billing (2026-12-17)

### Built

| Piece | Where |
|---|---|
| Migration: `customization_requests`, `customization_milestones`, `customization_events` (one timeline: status changes, comments, attachments, proposal, decisions; `internal` or `client` visibility), `platform_module_releases`; `platform_invoices` gets kind, discount, CGST/SGST/IGST, seller and buyer snapshots, amount paid, `partially_paid`, optional period; `platform_invoice_lines`; `platform_payments`. Existing invoices get one line each, and already-paid ones a verified payment. | `db/migrations/20261218100000-platform-customizations-billing.js` |
| Lifecycle REQUESTED → … → COMPLETED (plus REJECTED and CANCELLED). Pricing is fixed once the proposal is sent. A proposal needs a fee, and milestones that sum to the fee after discount. A move the Platform makes on the client's behalf (approval, acceptance) needs a note. | `lib/platform/customizationRules.ts`, `customizationStore.ts` |
| One-time invoices from a request (the whole fee or per milestone, re-invoiceable after a void). The module is registered (draft, tier `custom`, organization-specific), linked, released (version record) and granted to **that organization only**. | same; `/api/platform/customizations/*` |
| Client side: Administration → **Customization Requests** (`/admin/customizations`, privileged only). An organization admin can raise a request, read the proposal, approve or decline it, accept a delivery or ask for changes, and exchange messages and documents. They never see internal notes, cost, hours or the team. The organization always comes from the session. | `lib/customizationClient.ts`, `/api/admin/customizations/*`, `components/CustomizationRequestsView.tsx` |
| Billing: invoices made of lines; **monthly subscription invoices generated** from plan, extra employees, add-ons, priced module grants and agreed recurring customization fees. A month already billed is refused. Manual invoices for add-on, infrastructure, maintenance or other. | `lib/platform/invoiceRules.ts`, `billing.ts`, `/api/platform/invoices/*` |
| **One-time fees never recur**, enforced three ways: the generator has no input that carries one; one-time line kinds are forced non-recurring; the database CHECK refuses one. All three are tested. | `tests/unit/invoiceRules.test.ts` |
| GST: seller settings (GSTIN, state, SAC, default rate, payment instructions). Same state gives CGST + SGST; another state gives IGST. Seller and buyer are snapshotted per invoice. Without a seller GSTIN, invoices carry no GST. | `lib/platform/gst.ts`, `/api/platform/gst` |
| Offline payments (bank / UPI / cheque / cash / other): recorded with reference and optional proof, then **verified by a second person** (an owner may verify their own entry), or rejected with a reason. A verified payment gets an RCPT number and a printable receipt, and moves the invoice to part-paid or paid. A part-paid invoice can't be voided. | `billing.ts`, `/api/platform/payments/*`, `/platform/billing/[id]`, `/platform/billing/receipts/[paymentId]` |
| Module releases on the Module Master page. Recording one updates the module's version. | `/api/platform/modules/[key]/releases`, `ModuleReleases.tsx` |
| Platform documents (customization attachments, payment proofs) are stored in the organization's own storage area under a reserved `platform/` folder. `putFile` refuses it and `getFile` never serves it, so the generic `/api/uploads/file` route (open to any employee of the organization) can't leak them. Only the authorized platform and client routes read them. | `lib/fileStorage.ts` |
| Audit: every create, status change, pricing change, invoice, payment, verification, release and publish goes to `platform_audit_logs`. Client actions are logged as `org user <username>`. | routes |

### Deliberate choices

- **No automatic billing run.** Subscription invoices are generated as drafts from Platform → Billing, reviewed, then issued. Nothing is charged, suspended or removed automatically. A payment that never arrives changes nothing (brief §12).
- **The generator prices from today's plan, employees and grants**, not from history. Generate at the start of the month being billed.
- **An agreed recurring customization fee is billed from the customization** (from DEPLOYED onwards), not from the module grant. The grant made on publish therefore has no price, and a priced grant for the same module is skipped, so the fee is never charged twice.
- A client with no GSTIN is treated as same-state (CGST + SGST), and its invoice prints "place of supply not set". Add the GSTIN on the organization to fix it. This is a default, not tax advice: confirm the GST treatment with your accountant before issuing real invoices.
- One `customization_events` table instead of separate history, comment and attachment tables (§5.2). Visibility is a column on each row.

### Not done / needs you

- **Migration not run.** Run `20261218100000-platform-customizations-billing` on staging after Phase 2's migration.
- Enter the real **GST settings** (seller GSTIN, SAC, bank and UPI details) before issuing invoices.
- Clients can't yet see their invoices or receipts in the app, and nobody is emailed about proposals, decisions or invoices. Both belong to Phase 8 (billing and analytics).
- Infrastructure charges (included / monthly add-on / usage / separate) are Phase 8. Today an infrastructure invoice is a manual one.
- The UI has not been checked in a browser, per your preference. Whole-project `tsc` is clean, and so is lint on the new files.

Unit suite after Phase 3: 215 files passed and 1 skipped; 3,160 tests passed and 6 skipped. A mutation
check (removing the organization filter from the client routes) makes the isolation test fail, as it should.

## 12. Phase 4 status — infrastructure abstraction: dedicated databases (2026-12-17)

**Short version.** The routing layer, the configuration and secret handling, the connection test and the migration runner are built and unit tested. **Every organization still uses the shared database.** An organization reaches its own database only when its configuration is `active`. Nothing in Phase 4 can set that: getting there is the Phase 6 cut-over (copy the data, verify it, switch, keep a rollback). The `DEDICATED_DATABASES` flag is off by default, and while it is off, `db` and `sequelize` are the same objects as before.

### Built

| What | Where |
|---|---|
| Model definitions split from the shared connection, so the same 103 models can be built on any Sequelize instance. `db/models/index.js` is now just "shared connection + bundle". | `db/modelBundle.js`, `db/models/index.js` |
| Migration: `organization_database_configs` holds coordinates and a **secret reference** only (CHECK: `env:` / `local:` / `aws-sm:`); a version number bumps on every edit; status runs draft → validated → ready → (active, Phase 6) / disabled / error; CHECKs require full coordinates when dedicated, and a schema version when active. `infrastructure_secrets` holds ciphertext only. `infrastructure_health_checks` records each check. `down()` drops all three. | `db/migrations/20261219100000-infrastructure-database-routing.js` |
| Secrets: `env:NAME` is read from the server's environment. `local:<id>` is AES-256-GCM, keyed by `INFRA_SECRETS_KEY`, bound to its row id, and refused when `NODE_ENV=production`. `aws-sm:` is recognised but refused ("Phase 5"). Secrets are resolved **at connect time only**: the dedicated pool's password is a function pg calls while authenticating, so it never sits on the Sequelize config. No secret is returned by any route, written to the audit log or included in an error message. | `lib/infrastructure/secretBox.js`, `secrets.ts`, `dedicatedBundle.ts` |
| SSRF guard: the host is resolved once and **every** address checked. Loopback, link-local, the cloud metadata addresses (IPv4 and IPv6), multicast and reserved ranges are always refused. Private ranges (RFC 1918, CGNAT, ULA) are allowed only for on-prem or customer-managed configurations with "private network" ticked. Ports are on an allow-list. The connection goes to the checked IP, and TLS still verifies the hostname. This runs again before **every** new pool connection, not only when the config is saved. `INFRA_ALLOW_LOCAL_TARGETS=1` (never honoured in production) is for local tests. | `lib/infrastructure/targetGuard.ts` |
| Pool registry: one bundle per organization and configuration version (an edit never reuses an old pool). LRU, at most 5 connections per organization, a global connection budget (`DEDICATED_DB_CONNECTION_BUDGET`, default 40), idle bundles closed after 10 minutes, and a circuit breaker (3 connect failures → refused for 30 s, the broken pool closed). | `lib/infrastructure/poolRegistry.ts` |
| Router, which picks the database in this order: `runUnscoped` → shared; `runAsOrg(org)` → that org; the request's **verified** organization; otherwise shared. Only `active` configurations are routed. Fail-closed cases: before the routing snapshot has loaded, organization work throws; an active database whose schema is behind this build is refused; an open circuit is refused. **Nothing ever falls back from a dedicated database to the shared one.** The snapshot is preloaded at startup and refreshed every 30 s, and a failed refresh keeps the previous snapshot. | `lib/infrastructure/databaseRouter.ts` |
| `lib/db.ts` exports `db` and `sequelize` as context-resolving proxies **only when the flag is on**, and `sharedDb` / `sharedSequelize` for control-plane code. No call site changed (about 260 files import `db`). A `database-routing` request gate loads the snapshot before the other gates run. | `lib/db.ts`, `lib/infrastructure/routedProxies.ts` |
| Request organization: `proxy.ts` removes any client-sent `x-matrixiq-org` / `x-matrixiq-org-sig` headers on **every** pass-through, and sets them from the verified session. The value is HMAC-signed, so it is trusted only with a valid signature: proxy.ts doesn't run on static-looking paths, where a client could otherwise inject the header. The router reads it synchronously from Next's request store. | `lib/tenant/orgHeader.ts`, `lib/infrastructure/requestOrgHeader.ts`, `proxy.ts` |
| User → organization lookup is dedicated-aware: a dedicated organization's users are looked up in its own database, and the row must name that organization. Jobs and startup load the snapshot first. | `lib/tenant/requestOrg.ts`, `lib/entitlementGate.ts`, `lib/tenant/jobs.ts`, `instrumentation.ts` |
| Connection test: a one-off pg client to the checked address, with the configured TLS. It reports the server version, whether the session is encrypted, the newest migration and latency. It records a health check and moves the status (never to `active`). Error messages are mapped to safe text, and anything that looks like a connection string is redacted. | `lib/infrastructure/connectionTest.ts` |
| Migrating one organization's database: `npm run db:migrate:org -- <orgId> [--status]` reads the config from the control plane, resolves the password, re-checks the host and runs sequelize-cli with the URL only in the child process's environment. The URL is never printed. `EXPECTED_SCHEMA_VERSION` must equal the newest migration (a test enforces it). | `scripts/migrate-org-database.js`, `lib/infrastructure/schemaVersion.ts` |
| Platform UI: Organization → **Infrastructure** tab (owners and admins can see it; only owners can change anything). It covers mode, provider, host, port, database, user, TLS, CA reference, private network, pool, timeout and password (environment variable, or encrypted in development), plus Test connection, Disable / Enable, schema status with the migrate command, and health history. Every save, test and disable is audited with the kind of secret change, never its value. An active configuration can't be edited here. | `components/platform/OrgInfrastructurePanel.tsx`, `/api/platform/organizations/[id]/infrastructure/database{,/test,/disable}`, `lib/platform/viewer.ts` (`viewInfrastructure`, `manageInfrastructure`) |

### Tests

- `tests/unit/infrastructure.test.ts` (24): schema-version pin; secret references; seal/open (row swap, other key and tampering all fail); production refusal of `local:`; env resolution failing closed; SSRF classification of 22 addresses, including mixed DNS answers and metadata over IPv6; configuration rules (a test never activates); dedicated connection options hold no secret; pool registry (reuse, version change, budget LRU, bundle cap, idle, breaker, reconcile).
- `tests/unit/databaseRouter.test.ts` (16): every routing branch, run inside **Next's real request store**. An unsigned header, a wrongly signed one and a replayed signature all reach the shared database, never the dedicated one. Also covered: fail closed before the snapshot loads; schema behind → refused; failed refresh keeps the old snapshot; proxy.ts has no un-stripped pass-through; `lib/db` is the identical shared object with the flag off and routes with it on; the dedicated user lookup must name its own organization.
- Mutation checks: making the router accept unsigned headers fails 2 tests; routing to shared before the snapshot loads fails 3.
- `tests/unit/dedicatedDatabase.db.test.ts`: against a real second PostgreSQL. **Not run.** It is opt-in (`TEST_DEDICATED_DATABASE_URL`), and this machine has no PostgreSQL or Docker. So **no connection to a real dedicated database has been tested.**

Unit suite after Phase 4: 217 files passed and 2 skipped; 3,200 tests passed and 8 skipped. Whole-project `tsc` is clean, and so is eslint on the Phase 4 files.

### Known limits (by design, to be closed in later phases)

- ~~**No activation or cut-over.**~~ Resolved in Phase 6 (§14): `active` is set only by the verified cut-over.
- ~~**Cross-organization Platform scans**~~ Resolved in Phase 6 (§14): usage, costs and user counts read every active dedicated database (`lib/infrastructure/crossDatabase.ts`).
- ~~**Login**~~ Correction (Phase 6): this was wrong. The login route already runs inside `runAsOrg(org.id, …)` (`app/api/auth/login/route.ts`), so a dedicated organization's login reads its own database.
- The router relies on **Next's internal request store** (`next/dist/server/app-render/work-unit-async-storage.external`). A test pins its shape, so a Next upgrade that changes it fails a test instead of silently routing to shared. Check this test after every Next upgrade.
- The migration CLI connects by hostname (sequelize-cli has no IP pinning) with `rejectUnauthorized: false` from the shared config. It is an operator tool run from a trusted machine, not a request path.
- A migrated dedicated database also contains the control-plane tables (empty and unused), because the same migration set runs everywhere.
- The production build (`next build --webpack`) has not been run here, per your preference. Things to watch when you build: the `require` of Next's request-store module and of `db/modelBundle.js` from `lib/infrastructure/`.

### Needs you

- **Run the migration** `20261219100000-infrastructure-database-routing` on staging, after Phases 2 and 3.
- Decide the production secret store: `env:` references work today; AWS Secrets Manager (`aws-sm:`) is Phase 5 and needs an AWS account, IAM role and region.
- For customer-managed or on-prem databases: how they're reached (public with TLS, VPN or peering). Private addresses are refused unless "private network" is ticked.
- Set `INFRA_SECRETS_KEY` only in development and test, and leave `DEDICATED_DATABASES` off until the Phase 6 cut-over exists.

## 13. Phase 5 status — AWS for file storage (2026-12-17)

**Scope decided by you:** AWS is used for file storage only, with the S3 SDK already in the project (`@aws-sdk/client-s3`). **No new packages.** So this phase does not build STS AssumeRole, Secrets Manager or a KMS client:
- Database passwords stay `env:` references. `aws-sm:` is still recognised and refused.
- KMS is used only as S3 server-side encryption (SSE-KMS), which is a parameter on S3 writes and needs no KMS client.
- Customer buckets are reached through a **bucket policy** that grants NANTA's existing S3 principal access to one prefix, not through an assumed role.

The confused-deputy protection that ExternalId would have given comes from two things instead:
- the bucket owner account, sent on every request as `ExpectedBucketOwner`;
- a per-organization ownership token that the customer places in the bucket.

**Off by default.** With `ORG_STORAGE_ROUTING` unset, file storage does no lookup at all and behaves exactly as before.

### Built

| What | Where |
|---|---|
| Migration `organization_storage_configs`: the mode is shared, a NANTA-owned dedicated bucket, or the customer's own bucket. Each row has a bucket, region, prefix, optional KMS key ARN, bucket owner account and ownership token, a status (draft → verified → active / disabled / error), a version, `activated_at` and the last check. CHECKs: a 12-digit owner (required for customer buckets), bucket and region when not shared, and `activated_at` when active. No credential columns. `down()` drops the table. | `db/migrations/20261220100000-organization-storage-configs.js` |
| Rules: bucket names follow S3's rules but without dots (dots break TLS on virtual-hosted requests); the region must match a pattern; the prefix is normalised and traversal refused; the KMS key must be in the bucket's region; **there is no endpoint field**, since the SDK derives the endpoint from the validated region, so a configuration can't send the server to an arbitrary host. The generated bucket policy allows Get/Put/Delete on `bucket/prefix*` for NANTA's principal only (no listing, no bucket-level rights) and denies plain HTTP. There is a matching KMS key-policy statement limited to `kms:ViaService` = S3 in that region. | `lib/infrastructure/storageConfigRules.ts`, `storageConfigShared.ts` |
| Storage test, run with the same principal the app uses: (1) for a customer bucket, read `<prefix>.matrixiq-ownership` and compare it with this organization's token, writing **nothing** to an unproven bucket; (2) write an object with SSE-KMS or SSE-S3 and check S3 applied the configured key; (3) read it back; (4) delete it (a refusal is only a warning). Every request carries `ExpectedBucketOwner`. Errors are mapped to safe messages. | `lib/infrastructure/storageTest.ts` |
| Activation is a separate owner action. It needs a passing test of the **current** version within the last 24 hours. Existing files are not moved. Once a location has received files it is **locked** (it can't be edited), and disabling it makes it **read-only**, so no file is ever orphaned. | `lib/infrastructure/storageConfigStore.ts` |
| Routing in `lib/fileStorage.ts`: the organization's own location is tried first, and only for keys under that organization's own prefix. New files go there while it is active, with encryption and the bucket owner on every request. Reads fall back to the shared store, as the existing database ↔ S3 fallback does. If the routing snapshot can't be loaded, file storage refuses (fail closed). The snapshot is refreshed every 30 s, and immediately after test, activate and disable. | `lib/fileStorage.ts`, `lib/infrastructure/storageRouter.ts`, `s3Clients.ts` |
| Platform UI: under Organization → Infrastructure, a **10-step File storage setup**: mode, bucket and region, prefix, bucket owner, encryption, save, apply the policy (generated JSON), ownership file (token shown), test, activate. It also shows Disable, health history, and warnings when NANTA's S3 credentials or the routing flag are missing. Owners make changes; admins can view. Everything is audited. | `components/platform/OrgStorageSection.tsx`, `/api/platform/organizations/[id]/infrastructure/storage{,/test,/activate,/disable}` |

### Tests

- `tests/unit/orgStorage.test.ts` (19): rules (bucket, region, prefix traversal, KMS region, customer owner required, endpoint injection ignored); the generated policy (prefix-scoped, no listing, denies HTTP); a test never activates; activation gating (version, age, failure).
- Storage test against a fake S3: the full happy path with the owner on every request; a missing or foreign ownership token fails before any write; wrong KMS key; access denied; delete refusal only warns.
- Router: the flag off never looks anything up; fails closed.
- `fileStorage` end to end with a fake S3: unchanged without a location; an active location receives files under its prefix with SSE-KMS and the owner; files from before activation stay readable; disabled means read-only; another organization's key is never fetched from this bucket; a routing failure refuses rather than writing anywhere.
- Mutation checks: removing the ownership comparison, the own-prefix guard or `ExpectedBucketOwner` each fails a test.
- **Not tested against real AWS.** No bucket, KMS key or policy has been exercised; the exit gate ("verified against a real AWS sandbox") is still open.

Unit suite after Phase 5: 218 files passed and 2 skipped; 3,219 tests passed and 8 skipped. Whole-project `tsc` is clean, and so is eslint on the Phase 5 files.

### Known limits

- Existing files are **not copied** to a newly activated bucket; they keep being read from the shared store. A bulk copy (and a later "location retired" state) belongs with the Phase 6 migration system.
- The app never deletes files, so neither does routing. Retention and lifecycle rules are the bucket owner's business.
- One NANTA principal serves every bucket. Its key rotation is an operator task.
- Not built, by decision: STS AssumeRole with ExternalId, AWS Secrets Manager for database passwords, KMS envelope encryption of the local secret box, RDS IAM authentication and the on-prem connector design. Revisit if AWS use grows beyond storage.

### Needs you

- Run the migration `20261220100000-organization-storage-configs` on staging, after Phase 4's.
- Set `AWS_S3_ACCESS_KEY_ID` / `AWS_S3_SECRET_ACCESS_KEY` (already used by `FILE_STORAGE=s3`) and `AWS_S3_PRINCIPAL_ARN` on the server. Then try it end to end with a sandbox bucket before turning `ORG_STORAGE_ROUTING` on in production.

## 14. Phase 6 status — migration system (2026-12-17)

Moves one organization's data from the shared database to its dedicated one, verifies it, cuts over, and can roll back. Every step is logged and every action audited. **Nothing runs unless an owner presses Start**, and cut-over also needs `DEDICATED_DATABASES` on.

### Lifecycle

| Step | What happens |
|---|---|
| **Start** (config must be *Ready*; one open migration per organization, enforced by a partial unique index) | One transaction creates the migration and a `migrating` **write lock**. It then waits ~8 s so every server process has seen the lock. |
| **Validate** | Connection test passes; the target schema equals this build's; TLS is on (unless the config says `disable`); every copied table has identical columns on both sides; the target holds **no** rows of this organization; no *unclassified* table (no `organization_id`, not global, not control plane) holds rows. Any failure: nothing was copied. |
| **Copy** | Referenced global rows first (`organizations`, `festivals` …; `ON CONFLICT DO NOTHING`). Their columns that point into tenant tables (e.g. `festivals.created_by`) are cleared **in the copy only**. Then tenant tables in foreign-key order, in batches. Rows travel as PostgreSQL-built JSON (`row_to_json` → `json_populate_recordset`), so timestamps, numerics, bytea, arrays and jsonb are exact. Generated columns are skipped; identity and serial sequences are moved forward. Cyclic and self-referencing tables are copied with FK triggers suspended where the role allows it. |
| **Verify** | Per table: row count plus an md5 over every row's JSON in primary-key order, under fixed session settings (UTC, ISO dates, float digits, hex bytea), compared on both sides. A mismatch fails the run. **Failure** removes only rows this run wrote, unlocks, and leaves the shared database untouched. |
| **Cut over** (owner) | Re-verifies. Then, in **one** control-plane transaction: the config becomes `active` (version + 1, only if it is still the version that was copied); the migration becomes `cut_over` with a 14-day retain window; the lock becomes `source_retained`, so the old shared rows are **read-only**. Routing is then refreshed. |
| **Roll back** (owner) | Locks writes again. If the dedicated database changed since cut-over, its rows are copied back over the retained shared rows. In every case the shared rows must then match the dedicated database's checksums. Then the config goes back to `ready`, the migration is marked `rolled_back`, and writes are unlocked. After the grace period the now-duplicate dedicated copy is removed. A failed rollback **stays locked** (it is unsettled which copy is current) and can be retried. |
| **Abort** | For a verified (not cut-over) migration, or a run stuck in `running` for over 10 minutes with no process running it. It removes the target's copy and unlocks. |

Retained shared rows are **never deleted automatically**. Removing them is a separate, deliberate decision (brief: never delete customer data automatically).

### Built

| What | Where |
|---|---|
| Migration: `database_migrations` (status, step, plan, source and target checksums, rows copied, error, who and when, retain window), `database_migration_logs`, `organization_write_locks`. `down()` drops all three. The schema version was moved to it. | `db/migrations/20261221100000-database-migrations.js`, `lib/infrastructure/schemaVersion.ts` |
| Write locks on the connection itself: every Sequelize instance's `query()` is wrapped (shared and each dedicated database), so model calls and raw SQL are both covered. A write of a locked organization is refused **before it is sent**; reads always pass; control-plane work (`runUnscoped`) is not blocked. The organization is taken from `runAsOrg` or the signed request header. If the lock state can't be read, writes fail closed. Users get **423** with a readable message (`lib/apiError.ts`). | `lib/infrastructure/writeLocks.ts`, `lib/db.ts`, `dedicatedBundle.ts` |
| Copy plan (pure): control-plane / tenant / global / unclassified classification, topological order, cycles, reference copies, inbound foreign keys. Catalog reader; copier; checksums; runner; store. | `lib/infrastructure/migration/{plan,catalog,copier,conn,runner,migrationStore}.ts` |
| Rollback copy-back deletes shared rows only with FK actions suspended when other tables point into tenant rows (e.g. `festivals.created_by`). Otherwise it refuses and changes nothing, rather than letting `ON DELETE SET NULL` alter shared global data. | `copier.ts` `deleteOrgRows(…, requireRelaxed)` |
| Platform reads across databases: usage, costs, storage bytes and user counts run on the shared database **and** each active dedicated one. Shared rows of moved organizations are dropped (they're the retained copy). An unavailable dedicated database becomes a **warning**, never a silent zero. | `lib/infrastructure/crossDatabase.ts`, `lib/platform/{usage,costs,store}.ts` |
| While an organization is locked: its scheduled jobs are skipped (`skipped: 'data migration in progress'`), and its users see a maintenance banner. | `lib/tenant/jobs.ts`, `app/api/announcements/route.ts` |
| Database configuration edits and Disable return **409** while a migration is open. | `/api/platform/organizations/[id]/infrastructure/database{,/disable}` |
| API (view: owner and admin; actions: owner; every action audited): GET status, logs and lock; POST start; POST `{action: cutover | rollback | abort}`. Long runs continue after the response via `after()`. | `/api/platform/organizations/[id]/infrastructure/migration{,/[migrationId]}` |
| UI: a **Data migration** card under Organization → Infrastructure. It shows status, step, rows copied, the lock, per-table verification (rows and checksum on both sides) and the log, with Start / Cut over / Abort / Roll back (Retry) buttons and confirmations. It polls while running. | `components/platform/OrgMigrationSection.tsx` |

### Tests

- `tests/unit/dbMigration.test.ts` (23):
  - plan classification, order, cycles, references and inbound FKs;
  - checksum and schema comparison;
  - the copier SQL (JSON transport, generated columns, identity, quoting, cleared reference pointers);
  - batching and sequence reset; delete order; refusal without FK suspension;
  - write detection; lock semantics (`migrating` vs `source_retained`, shared vs dedicated); the signed-header organization; the unscoped bypass; fail-closed; 423 mapping;
  - cross-database filtering, including an unavailable database.
- `tests/unit/dbMigrationRunner.test.ts` (10), the full lifecycle on in-memory databases:
  - happy path: copy → verify → cut over → change → roll back, with matching data;
  - rollback with no changes;
  - a failed copy cleans up and unlocks;
  - pre-existing target rows are refused and left alone;
  - unreachable, old-schema or unencrypted target;
  - Ready-only, one at a time;
  - cut-over refused with routing off, after drift, or after a config edit;
  - abort;
  - a rollback that doesn't verify stays locked;
  - a failed rollback can be retried.
  - Connection strings are redacted in errors and logs.
- **Mutation checks: 13 of 13 caught.** Each of these was broken in turn, and each broke a test:
  - `source_retained` writable on shared;
  - the unscoped bypass removed;
  - fail-open on lock errors;
  - reference pointers kept;
  - deleting without FK suspension;
  - double-counted shared rows;
  - no re-verify at cut-over;
  - failed copy left in the target;
  - pre-existing rows deleted;
  - no verification on rollback;
  - inbound FKs ignored;
  - routing-off cut-over;
  - unencrypted target accepted.
- **Exit gate — NOT verified.** `tests/unit/dbMigrationRoundTrip.db.test.ts` is the real-PostgreSQL round trip:
  - a seeded organization goes shared → dedicated → changed → back;
  - checksums match at each step;
  - the data covers exact values, generated and identity columns, a self-reference, a deferred FK cycle, and global-row pointers.
  
  It is opt-in (`TEST_MIGRATION_DATABASE_URL`, a throwaway database; refused if it equals `DATABASE_URL`). This machine has no PostgreSQL, Docker or WSL, so **it was skipped**. The copier's SQL has therefore never run against PostgreSQL. Run this test before using Phase 6 anywhere.

Unit suite after Phase 6: 220 files passed and 3 skipped; 3,253 tests passed and 12 skipped. Whole-project `tsc` is clean, and so is eslint on the Phase 6 files. The raw-SQL scanner treats `lib/infrastructure/migration/` as control plane (dynamic SQL, always filtered by an explicit organization id).

### Known limits

- **Multi-process propagation.** Locks reach other processes within ~3 s (the copier waits 8 s); routing within 30 s. A process that misses both for longer (e.g. a stalled one) could write to the old location. A shared notification channel would close this.
- **Turning `DEDICATED_DATABASES` off after a cut-over** leaves that organization read-only: its shared rows are `source_retained` and nothing routes to its database. Roll back first.
- **Retained shared rows are never removed.** After the window that is a manual, deliberate step (not built). *(Later: built in Phase 14, §22, as an owner-only removal.)*
- **Large tables** are paged with OFFSET in primary-key order, which is fine for this app's sizes but slow for very large tables, and copying runs within request-process limits (`after()`). A worker queue is the upgrade path.
- **Suspending FK triggers** needs a role allowed to set `session_replication_role` (superuser, or `GRANT SET` on PG 15+). Without it, cyclic tables may fail to copy, and a rollback copy-back is refused while global rows point into tenant rows.
- **During the lock** users can read but not save. Routes that use `apiErrorResponse` return 423; routes that handle errors themselves may still show a 500. Logins that write (login history) fail during the copy too.
- **Cross-organization references** (a tenant row pointing at another organization's row) fail the copy with a foreign-key error, by design. Such data needs fixing first.
- In the dedicated database, copies of global rows have their pointers into tenant data (e.g. `festivals.created_by`) cleared. The shared originals keep them.
- Files are not moved (Phase 5 storage keeps reading old files from the shared store).

### Needs you

- Run the migration `20261221100000-database-migrations` on staging (after Phases 4–5), and `npm run db:migrate:org -- <id>` for each dedicated database.
- **Run the round-trip test against a throwaway PostgreSQL** — the exit gate. Then rehearse one real organization on staging: Start → check the verification table → Cut over → Roll back.
- Give the migration role permission to set `session_replication_role` on both databases, or accept the limits above.

## 15. Phase 7 status — organization infrastructure dashboard (2026-12-17)

The brief's §6: an infrastructure area for the **organization's Super Admin** at `/settings/infrastructure`. They can view masked status, health and usage, request changes, and submit database credentials once. **Only the Platform (owner role) approves**, and nothing goes live on approval: a database still goes through the Phase 6 test → migrate → cut-over flow, and a bucket still needs its test and activation.

**Decided by you:** submitted passwords go in an **application vault**, not AWS Secrets Manager (AWS stays storage only):
- AES-256-GCM in `infrastructure_secrets`, with keys from `INFRA_VAULT_KEYS`.
- It is allowed in production. The old `local:` box stays development-only.

### Built

| What | Where |
|---|---|
| **Vault** (`vault:<id>` references):<ul><li>A keyring: the first key seals and any listed key opens, so keys can be rotated.</li><li>Each ciphertext is bound to its row id, organization and purpose (AAD), so it can't be swapped to another organization or row.</li><li>Values are decrypted only when a connection is opened, and never returned or logged.</li><li>Revoking **erases** the ciphertext and keeps the row for audit.</li><li>Rotation: `npm run vault:rekey [-- --apply]` re-seals secrets sealed with an older key, one row per transaction.</li><li>The CLI `db:migrate:org` opens vault references.</li><li>The Platform's own database form also offers "Store encrypted in the vault".</li></ul> | `lib/infrastructure/secretBox.js`, `secrets.ts`, `scripts/vault-rekey.js`, `scripts/migrate-org-database.js` |
| Migration `infrastructure_change_requests`:<ul><li>Kinds: database, password rotation, storage, other.</li><li>Statuses: submitted, approved, rejected, cancelled.</li><li>Non-secret `details` (jsonb); `secret_ref` limited to `vault:` by a CHECK; the last test result.</li><li>One open request per kind per organization (partial unique index).</li><li>`down()` drops it. The expected schema version was moved to it.</li></ul> | `db/migrations/20261222100000-infrastructure-change-requests.js` |
| Rules (pure):<ul><li>What an organization may ask for: a NANTA-hosted database, RDS / own / on-prem PostgreSQL, a NANTA bucket, its own S3 bucket, a password rotation, or "other". Validated by the same rules as the Platform forms.</li><li>An organization **cannot** set pool size, timeouts or a CA `env:` reference (those stay NANTA's), and cannot supply an S3 endpoint.</li><li>Masking: account `••••••••9012`, host `ac•••.amazonaws.com`, bucket `acm•••les`, KMS reduced to region and masked account.</li><li>The request view never includes the secret reference, only "password submitted".</li></ul> | `lib/infrastructure/changeRequestRules.ts`, `changeRequestShared.ts` (client-safe) |
| Store:<ul><li>**Create:** the password is sealed in the vault before the row is written, and revoked if the insert fails.</li><li>**Cancel / decline:** the password is destroyed.</li><li>**Approve:** the request is claimed, then applied. A database or bucket is saved as a **draft** configuration using the vault reference. If applying fails, the request returns to "submitted" with nothing changed. Refused while a migration is open, and for an organization already on a dedicated database (moving again is a migration).</li><li>**Password rotation of a live database:** the new password must pass a real connection test, then the reference is swapped (only if the configuration version is unchanged), the old secret revoked and the organization's pool restarted.</li><li>**Pre-approval test** of a submitted database. When the **organization** starts it, private addresses are always refused, even for on-prem: otherwise a customer could make NANTA's server probe NANTA's own network. The Platform tests private-network targets.</li></ul> | `lib/infrastructure/changeRequestStore.ts` |
| Organization view (pure builder plus loader):<ul><li>Deployment mode; database engine, provider, masked location, status, TLS, schema, health and last check, and a migration in progress.</li><li>Storage provider, masked bucket and account, region, encryption, status and health.</li><li>Database and file usage from the Platform's hourly snapshots. The page waits at most 2.5 s, otherwise "being calculated".</li><li>**Backups: "not tracked"**, with who is responsible. Nothing is invented.</li><li>Health, and data residency (what is where, including what always stays with NANTA).</li><li>Available options, plus setup steps for a customer bucket: bucket policy, KMS statement, ownership object and token.</li><li>Check messages appear only for infrastructure the organization owns. NANTA's hosts are never described.</li></ul> | `lib/infrastructure/orgInfrastructureView.ts`, `orgInfrastructureLoad.ts`, `orgInfrastructureShared.ts` |
| Organization API, Super Admin only; the organization always comes from the session; every action is in the Platform audit log:<ul><li>`GET /api/settings/infrastructure`</li><li>`POST …/requests`: 10 per hour per organization.</li><li>`POST …/requests/[id]` (cancel, test): another organization's id is "not found".</li><li>`POST …/verify` (database or storage): **5 network actions per 10 minutes** per organization. Database results return only ok and latency.</li></ul> | `lib/orgInfrastructureClient.ts`, `lib/infrastructure/actionRateLimit.ts`, `app/api/settings/infrastructure/**` |
| Page **Administration › Infrastructure**: status cards, Verify buttons, S3 setup steps, usage, backups, residency table, options with Request, the request form (password plus confirmation, cleared after sending, never shown again) and the request list with Test / Cancel. `/settings` and `/api/settings` are inside the privileged gate; the page and APIs narrow it to `superadmin`. The menu tile is shown to Super Admin only (core, not plan-gated). | `app/settings/infrastructure/page.tsx`, `components/OrgInfrastructureSettings.tsx`, `lib/adminAreaAccess.ts`, `lib/moduleConfigStore.ts`, `lib/moduleCatalog.ts`, `lib/backNavigation.ts` |
| Platform:<ul><li>A **Requests from the organization** card on the Infrastructure tab: Test / Approve / Decline. Declining needs a note.</li><li>**Infrastructure requests**, an inbox across organizations, under Operations.</li><li>View: owner and admin. Decide: owner. Audited.</li></ul> | `components/platform/OrgInfraRequestsSection.tsx`, `app/platform/infrastructure-requests/page.tsx`, `/api/platform/organizations/[id]/infrastructure/requests{,/[requestId]}` |

### Tests

- `tests/unit/orgInfrastructure.test.ts` (19):
  - **Vault:** a round trip; tampering, or using another organization, purpose or row, fails; rotation; malformed keys.
  - **secrets.ts:** only ciphertext is stored; vault references resolve in production while `local:` stays refused; another organization gets "not found"; revoking erases the ciphertext.
  - **Request parsing:** operational fields are ignored, plus TLS / private network / port / bucket rules.
  - **Masking**, and the view never containing a secret reference.
  - **Organization view:** no host, user, env name or reference anywhere in the JSON; NANTA check messages hidden; the setup block only for a customer bucket not yet active.
  - **Gating and rate limit.**
- `tests/unit/changeRequestStore.test.ts` (12):
  - **Vault on create:** the password goes to the vault; with no vault, no password is accepted; a failed insert revokes the secret; one open request per kind.
  - **Cancel / decline:** they destroy the secret and don't work across organizations.
  - **Approve:** it saves with the reference and never the password; a failed apply reverts the request; NANTA-provisioned requests are approved without touching configuration.
  - **Rotation:** tested first, swapped only on success, old secret revoked, pool restarted.
  - **Pre-approval tests:** an organization-started test can't reach private addresses.
  - **Routes:** Super Admin only; the organization comes from the session, not the body; the password never comes back; another organization's request is "not found".
- **Mutation checks: 11 of 11 caught.** Each of these was broken in turn, and each broke a test:
  - vault not bound to the organization;
  - organization test reaching the private network;
  - rotation without a test;
  - cancel or decline keeping the password;
  - failed insert keeping the password;
  - failed apply left approved;
  - non-Super Admin allowed;
  - host unmasked;
  - NANTA check messages shown;
  - secret reference in the view;
  - organization setting operational fields.
- An existing test that pinned the old `aws-sm:` wording ("Phase 5") was updated to "not supported".

Unit suite after Phase 7: 222 files passed and 3 skipped; 3,284 tests passed and 12 skipped. Whole-project `tsc` is clean, and so is eslint on the Phase 7 files. Nothing was run against a real database, and the vault's stored path is exercised against a fake control plane.

### Known limits

- **The vault key lives on the app server.** A database leak alone exposes no password, but a server compromise does, because the key and the ciphertext are both reachable from there. That is the trade-off you chose over a managed secrets service. Keep `INFRA_VAULT_KEYS` out of the database and its backups.
- **Rate limits are per process**, in memory, like the app's other caches. Restarting clears them.
- **No step-up authentication.** Approving is guarded by the Platform owner role and its existing TOTP login, but there is no fresh-MFA check per action (brief §11; Phase 9).
- **Backups are not tracked.** The page says so instead of inventing a status.
- **Usage is hourly**, from the Platform snapshot. With S3, files in the organization's own bucket are not counted (the page notes it).
- **Private-network databases:** an organization may ask for one, but only the Platform can test it before approval. The approver must check the address is the agreed VPN endpoint (the card says so). After approval, the organization's Verify uses the approved configuration.
- **Approval doesn't provision anything.** "NANTA-hosted" requests are approved and then carried out by an operator.

### Needs you

- Run the migration `20261222100000-infrastructure-change-requests` on staging. As every phase, it moves the expected schema version: run `npm run db:migrate:org -- <id>` for dedicated databases, or routing to them fails closed.
- Generate `INFRA_VAULT_KEYS` for each environment (command in `.env.example`) and store it the way you store `ADMIN_SESSION_SECRET`.
- Try the flow end to end on staging: a Super Admin requests an RDS database and tests it; a Platform owner approves; then test → migrate → cut over.

## 16. Phase 8 status — billing and revenue (2026-12-17)

Phase 3 already handled subscriptions, add-ons, customization invoices, GST, offline payments with verification by a second person, and receipts. Phase 8 adds three things:

- infrastructure charges, as brief §12 requires;
- the split of a monthly bill into components;
- revenue reporting, plus the organization's own view of its invoices.

### Built

- **Infrastructure billing setting.** One row per organization in `organization_infrastructure_billing` (migration `20261223100000`).
  - It is control-plane data: it is never copied to, or deleted from, a dedicated database. `lib/infrastructure/migration/plan.ts` lists it.
  - No row means **Included**, which is what every organization had before.
  - There are four modes (`lib/platform/infraBillingRules.ts`):
    - **Included:** nothing is charged, and the preview says "Infrastructure: included".
    - **Monthly add-on:** a fixed amount on the subscription invoice, as its own `infrastructure` line.
    - **Charged by usage:** an optional base amount, plus the GB above an included allowance × a rate. Database and files are charged separately.
    - **Billed separately:** a fixed amount on its own invoice of kind `infrastructure`, never on the subscription invoice.
  - An optional **maintenance** charge (line kind `maintenance`) goes on whichever invoice carries the infrastructure.
  - Fields the mode doesn't use are cleared on save.
  - Saves are versioned, so two people editing at once get a conflict instead of a silent overwrite. Every save is audited, with the before and after values.
- **Invoice generation.** `previewSubscription` and `generateSubscriptionInvoice` in `lib/platform/billing.ts` add the infrastructure lines.
  - In separate mode, the monthly run also drafts the infrastructure invoice (`generateInfrastructureInvoice`). Each invoice kind is protected against duplicates per month on its own.
  - **Usage billing fails closed.** If usage mode has no reading for a part it charges for, the organization's invoice is refused with a reason. It is never drafted with the charge missing.
  - A partial S3 scan doesn't count as a reading.
  - One-time fees are still never recurring (unchanged).
  - Generation still makes drafts only: there is no automatic billing run, and a missed payment changes nothing.
- **Monthly bill breakdown.** On Platform → Organization → Overview, a new card "Infrastructure billing & monthly bill" (billing roles only) shows the setting and what next month's invoices would contain.
  - The amounts are split into the brief's components: base subscription, premium modules and add-ons, custom module subscription, infrastructure, maintenance, and other. One-time development is listed but never appears here.
  - The API is `GET`/`PUT /api/platform/organizations/[id]/infrastructure-billing`, behind the `manageBilling` permission.
- **Revenue report** (`/platform/revenue`, billing roles, sidebar → Business):
  - **Invoiced:** issued, partly paid and paid invoices, by invoice month, **excluding GST**, split by component. A discount is spread over the lines in proportion.
  - **Collected:** verified payments, by the month they were verified, excluding GST, split like their invoice.
  - **Outstanding:** what is still owed **including GST**, aged into not yet due, 1–30, 31–60, 61–90 and 90+ days overdue.
  - **Per organization:** invoiced, collected, outstanding and overdue.
  - Drafts and void invoices never count.
  - The rules are pure (`lib/platform/revenueRules.ts`).
- **Organization's own billing**, under Administration → MatrixIQ Subscription (`/settings/billing`, invoice and receipt pages, Super Admin only):
  - Shows the invoice list, what is outstanding and overdue, the printable invoice with its GST split and payment instructions, payments, and printable receipts.
  - The organization comes from the session (`requestOrgId`). Another organization's id reads as "not found".
  - The client never sees drafts, rejected payments (their reason is internal), proof file paths, internal references, or which staff member recorded or verified a payment (`lib/platform/clientBilling.ts`).

### Verified

- `tests/unit/infraBillingRules.test.ts` (25 tests):
  - **Input checks:** modes, amounts and per-mode clearing.
  - **Each mode's lines:** the usage arithmetic, failing closed without a reading, and the component mapping.
  - **Revenue rules:** discount spread, drafts and void excluded, collected ex-GST and verified-only, old invoices without lines, aging boundaries, a range across a year end.
  - **Client view:** nothing internal leaks; drafts and rejected payments are hidden.
  - **Cross-organization loaders:** another organization's invoice or receipt is not found.
- `tests/unit/infraBillingGenerate.test.ts` (12 tests), against an in-memory table:
  - **Generator, by mode:** Included / add-on / usage / separate produce the right invoices and lines.
  - **Usage reads:** usage is never read unless needed; usage without a reading refuses the invoice.
  - **Repeat runs:** a second run creates nothing.
  - **Separate invoice:** refused for any other mode.
  - **Route:** permission, validation, version conflict, audit, and a 404 for an unknown organization.
- `dbMigration.test.ts` pins the new table as control-plane data.
- **Mutation checks: 16 of 16 caught.** Each of these was broken in turn, and each broke a test:
  - usage billed without a reading;
  - separate folded into the subscription invoice;
  - allowance ignored;
  - Included keeping an amount;
  - separate lines on the subscription invoice;
  - generator ignoring the usage problem;
  - duplicate month allowed;
  - drafts counted as revenue;
  - GST counted in collections;
  - unverified payments counted;
  - another organization's invoice visible;
  - another organization's receipt visible;
  - rejected payment shown;
  - draft shown;
  - PUT without permission;
  - billing table migrated as tenant data.
  - Two of these were missed at first; tightening the tests catches them.

Unit suite after Phase 8: 224 files passed and 3 skipped; 3,321 tests passed and 12 skipped. Whole-project `tsc` and eslint on the Phase 8 files are clean. Nothing was run against a real database.

### Known limits

- **Usage is a snapshot, not a monthly average.** Usage billing reads the Platform's latest hourly snapshot when the invoice is drafted, and the line states the reading date. There is no per-month history of bytes, so drafting a past month uses today's usage. Draft usage invoices at the start of the month they cover.
- **The setting applies forward only.** Invoices already drafted or issued keep their lines. A draft can be voided and regenerated.
- **No email.** Invoices and receipts are not emailed. The client sees them under Administration → Billing, and NANTA can still print or send them as PDFs.
- **The client view is Super Admin only.** Finance staff with other roles can't see invoices in the app yet.
- **Revenue is by invoice date, not spread over the service period.** It is not accounting revenue recognition. Collections are split in proportion to the invoice's components, not matched line by line.
- **No online payment gateway** (out of scope: the brief asks for offline workflows).

### Needs you

- Run migration `20261223100000-organization-infrastructure-billing` on staging. It moves the expected schema version: run `npm run db:migrate:org -- <id>` for dedicated databases, or routing to them fails closed.
- Set the infrastructure billing of each organization with a dedicated database or bucket. Until then it is Included.
- Check one month on staging: generate the drafts, compare them with the Overview preview, issue one, record and verify a payment, then check `/platform/revenue` and the client's Administration → Billing.

## 17. Phase 9 status — security and tests (2026-12-17)

Phase 9 covers brief §11 (platform security) and §16 (the 20 required tests). Each of the 20 tests is mapped to a real test, and that mapping is itself checked by a test.

### Built

- **Tamper-evident Platform audit log** (`lib/platform/auditChain.ts`, migration `20261224100000-platform-audit-chain`).
  - Each new row carries `seq`, `prev_hash` and `hash`. The hash is SHA-256 over the row's content plus the previous hash, so every row is chained to the one before it.
  - The writer (`logPlatformAction`) takes a Postgres advisory lock for its transaction, so two writes can't fork the chain.
  - The table is **append-only in the database**: triggers refuse UPDATE, DELETE and TRUNCATE. Its foreign keys are dropped, because a cascading delete or SET NULL would rewrite history.
  - **Platform → Audit → Check integrity** (owners) walks the chain. It reports the first row that is missing, out of order, unlinked or edited. Rows written before this phase have no hash and are reported as "unchained", not as broken. The check itself is audited.
- **Step-up confirmation for sensitive actions** (`lib/platform/stepUp.ts`). The following need a fresh two-factor code from the last 10 minutes:
  - a dedicated database: save or disable;
  - storage: save, activate or disable;
  - a database migration: start or act on;
  - approving an infrastructure request;
  - adding a team member or changing one.

  Without a fresh code the API answers 403, and a dialog asks for the code, then retries. An owner without two-factor is walked through enrolling first, with their password. The confirmation is a separate signed cookie, bound to the person and their session; signing out clears it. Successes and failures are audited, and failures count toward the login lockout.
- **Sessions end after security changes.**
  - *Platform:* when an owner changes someone's role or status, resets their password or resets their two-factor, `platform_users.sessions_revoked_at` is set (migration `20261224110000`). Every session and step-up issued before that moment is refused on its next request.
  - *Organizations:* a role change, or a password reset by an admin, now moves the user's `sessionEpoch` (`sessionEndingChange` in `lib/userStore.ts`). Their open sessions end.
- **TLS for the shared database** (S6, `db/config/ssl.js`). `DATABASE_SSL_MODE` takes three values:
  - `verify-full`: checks the certificate and the host name, with an optional `DATABASE_SSL_CA`;
  - `require`: encrypts without checking the certificate. This is the default for a remote host, and production logs a warning;
  - `disable`: no TLS. This is the default for a local host.

  An unknown mode or an unreadable CA stops start-up. The app, sequelize-cli, `migrate-org-database` and `vault-rekey` all use the same setting.
- **Content-Security-Policy** (`lib/security/contentSecurityPolicy.js`, wired in `next.config.ts`).
  - A baseline is always enforced: `object-src 'none'; base-uri 'self'; frame-ancestors 'none'`.
  - The full policy (`default-src 'self'`, scripts, styles, images, connections and so on) ships **report-only** by default. Violations go to `/api/public/csp-report`, which logs them as `[csp]`; that endpoint is size-capped and rate-limited and keeps only origin and path.
  - `CSP_MODE=enforce` turns the full policy on.
- **SSRF guard: IPv6 rewritten** (`lib/infrastructure/targetGuard.ts`). The new probe tests found real bypasses: `0:0:0:0:0:0:0:1`, `::ffff:7f00:1` and `::ffff:a9fe:a9fe` (the metadata address) were all classed as public.
  - Addresses are now expanded before they are classified.
  - Any address that carries an IPv4 address inside it (v4-mapped, SIIT, NAT64, 6to4) is judged by that IPv4 address.
  - IPv4-compatible, NAT64 local-use, Teredo, documentation, discard and site-local addresses are refused.
  - The IPv4 documentation ranges are now refused too.
- **No credentials in connection errors.** `safeMessage` in `lib/infrastructure/connectionTest.ts` blanks out:
  - the actual password;
  - any `postgres://` URL;
  - `password= / secret= / token=`-style pairs.

  This applies to whatever text the driver returned.
- **Unit tests can no longer reach a real database.** `tests/setup/noLiveDatabase.ts` points `DATABASE_URL` at a closed local port for every test file (see the incident below).

### Verified

- New test files:
  - `securityHardening.test.ts` (37): the chain, writer and verifier; the migration SQL; step-up tokens; all 10 sensitive routes refusing without step-up; the step-up route; revocation through the real viewer check and through each team change; TLS modes; CSP.
  - `ssrfAndCredentialLeak.test.ts` (41).
  - `briefPlatformAndJobs.test.ts` (5): brief items 11 and 18, through the real proxy, route check, job runner and database router.
  - `performanceBudget.test.ts` (6).
  - `briefRequirements.test.ts` (23).
- **Brief §16 traceability.** `tests/unit/briefRequirements.test.ts` fails if any proving test below is renamed or removed. It also checks that the suite can't reach the app database and hasn't shrunk.

| # | Requirement | Proved by |
|---|---|---|
| 1 | Org A cannot access Org B data | `tenantHooks` "filters a find by the running organization"; `tenantIsolation.db` (needs `TEST_DATABASE_URL`) |
| 2 | Shared database scoping | `tenantScoping` "adds the org as the whole where" |
| 3 | Dedicated database routing | `databaseRouter` "routes an active dedicated organization" |
| 4 | Org A cannot reach Org B's database | `databaseRouter` "never trusts a client-made header" |
| 5 | Invalid database configuration fails securely | `databaseRouter` "refuses an active database whose schema is behind" |
| 6 | Failed connections expose no credentials | `ssrfAndCredentialLeak` "a failed connection test reports, logs and returns no password" |
| 7 | Disabled modules blocked at the API | `entitlementEnforcement` "refuses an API call into a module" |
| 8 | Plan changes update entitlements | `entitlementRules` "a plan gives exactly its modules" |
| 9 | Per-module overrides | `entitlementRules` "add-ons and assigned grants add modules outside the plan" |
| 10 | Expired modules inaccessible | `entitlementRules` "expired, not-yet-started and revoked grants give nothing" |
| 11 | Org Super Admin cannot reach Platform administration | `briefPlatformAndJobs` (3 tests) |
| 12 | Custom modules stay organization-isolated | `entitlementRules` "a custom module built for organization A never reaches organization B" |
| 13 | One-time charges never recur | `invoiceRules` (2 tests) |
| 14 | Migration preserves data integrity | `dbMigrationRunner` "copies, verifies, cuts over and rolls back" |
| 15 | Failed migration supports rollback | `dbMigrationRunner` "a failed copy removes what it wrote", "a failed rollback stays locked" |
| 16 | AWS role assumption uses the right organization's configuration | **Adapted:** AWS is limited to S3 storage (your decision), so there is no STS role assumption. `orgStorage` "every request names the bucket owner" |
| 17 | File access stays tenant-isolated | `orgStorage` "another organization's key is never fetched…"; `customizationIsolation` "getFile never serves one" |
| 18 | Background jobs use the right tenant database | `briefPlatformAndJobs` (2 tests) |
| 19 | Platform audit records sensitive changes | `securityHardening` "chains every entry under a lock…"; `infraBillingGenerate` "PUT validates, saves at the expected version and audits" |
| 20 | Existing functionality still works | The whole unit suite (below) |

- **Mutation checks: 14 of 14 caught.** Each of these was broken in turn, and each broke a test:
  - step-up removed from a route;
  - the revocation check dropped from the viewer;
  - role or status changes no longer revoking;
  - unsorted canonical JSON;
  - the previous-hash link not checked;
  - the chain lock changed to a try-lock;
  - v4-mapped or 6to4 addresses not unwrapped;
  - the secret value not redacted;
  - the CSP baseline emptied;
  - `verify-full` not verifying;
  - an organization role change keeping sessions;
  - the test database guard removed.

  Two of these were missed at first. The revocation test had checked the helper but not the real viewer, and had covered only password and two-factor resets; the tests now cover both, and catch them.
- **Unit suite after Phase 9:** 229 files passed and 3 skipped; 3,430 tests passed and 15 skipped. Whole-project `tsc` is clean. Eslint on the Phase 9 files shows 0 errors and 4 warnings, all four already there before this phase. Nothing was run against a real database, a browser or a real authenticator app.

### Incident: tests read the live database

While Phase 9 was being written, one run of the new `briefPlatformAndJobs.test.ts` loaded the database layer before its fake was installed. It connected to the `DATABASE_URL` in `.env.local` and made **read-only** queries: the organization list, a `SELECT 1`, and possibly the write-lock lookup. Nothing was written. The test was fixed.

The new suite-wide guard then showed that `modelRegistration.test.ts` had been querying the live database's `information_schema` on **every** test run, before this work started. That test now runs only against `TEST_DATABASE_URL`. The guard makes it impossible for any unit test to reach `DATABASE_URL` again, and a test checks that the guard is in place.

### Known limits

- **The audit chain proves edits, not a cut-off end.** If the newest rows are deleted (with the triggers bypassed), the shorter chain still verifies. Only a copy of the head (seq and hash) kept outside the database would detect that. A database superuser can also disable the triggers: the chain makes such edits detectable, not impossible.
- **A step-up or login code can be reused** within its 30-second window. Nothing records codes that have already been used.
- **Rate limits are per server process.** The login lockout and the CSP report limit are kept in memory, so they reset on restart and aren't shared between instances.
- **The CSP keeps `'unsafe-inline'`** for scripts and styles (Next's inline bootstrap, no nonces yet), and is report-only until you enforce it.
- **TLS still defaults to `require`** (encrypted, certificate unchecked) until `DATABASE_SSL_MODE=verify-full` is set.
- **Brief item 16 is adapted.** No STS role assumption exists, so none is tested.
- `tenantIsolation.db`, `dbMigrationRoundTrip.db` and the `modelRegistration` column checks need `TEST_DATABASE_URL` and were not run.

### Needs you

- Run migrations `20261224100000-platform-audit-chain` and `20261224110000-platform-session-revocation` on staging. They move the expected schema version: run `npm run db:migrate:org -- <id>` for dedicated databases, or routing to them fails closed.
- Set `DATABASE_SSL_MODE=verify-full` with `DATABASE_SSL_CA` (Supabase: Project Settings → Database → SSL). Then check that the app and `npm run db:migrate` still connect.
- Watch the `[csp]` log lines on staging while you use the app. Once they are quiet, set `CSP_MODE=enforce` and rebuild (it's read at build time).
- Each Platform owner should set up two-factor. Sensitive actions now ask for a code, and offer enrolment if there is none.
- After the migration, use Platform → Audit → Check integrity once: older rows show as unchained, and new ones should verify.
- Point `TEST_DATABASE_URL` at a disposable Postgres with "test" in its name, and run the `.db` tests.

## 18. Phase 10 status — final deliverables (2026-12-18)

The brief has nine phases. "Phase 10" is its §17, *Final deliverables*: documentation of what was built, with an honest status for each item.

### Built

- **`docs/enterprise/`**, one document per group of deliverables:
  - `README.md`: the index, plus a status table for all 17 deliverables;
  - `architecture.md`: request flow, control plane, engines, AWS scope, services and screens;
  - `database-schema.md`: every table and column, and each migration's `down()`;
  - `api.md`: every enterprise endpoint, with method, permission, step-up, input and result;
  - `environment.md`: switches, secrets, and values per stage;
  - `security.md`: controls by threat, plus the known gaps;
  - `operations.md`: deploy, switch rollout order, runbooks, and rollback per migration;
  - `testing.md`: tests by area, the brief's 20, the opt-in tests, and what has not run.

  `DEPLOYMENT.md` and `ROLLBACK.md` now point to `operations.md`.
- **`tests/unit/enterpriseDocs.test.ts`** (12 tests) keeps the documents true:
  - every documented endpoint exists with its method;
  - every route in the enterprise areas is documented;
  - step-up markings match the code;
  - every migration is in the schema and rollback docs, and the newest is the expected schema version;
  - every documented variable is in `.env.example`, with no duplicates;
  - every relative link and anchor resolves.

  Writing `api.md` this way surfaced one existing endpoint that had been missed (`POST /api/platform/plans/apply-cost-prices`). It is now listed.
- **`.env.example`:**
  - The duplicate `TENANT_SCOPING` entry is removed. It predates this work.
  - The opt-in test variables are now documented correctly. They are three separate ones (`TEST_DATABASE_URL`, `TEST_DEDICATED_DATABASE_URL`, `TEST_MIGRATION_DATABASE_URL`), not one, as §17's note had said.

### Defect found and fixed: vault passwords refused by a database constraint

While documenting the schema, a real bug from Phase 7 turned up:

- Migration `20261219100000` allows only `env:`, `local:` and `aws-sm:` in `organization_database_configs.secret_ref`. It was written before the vault existed.
- Approving an organization's database or password request writes a `vault:` reference into that column.
- So on a real database, every such approval would have failed with a check-constraint violation.
- The unit tests use in-memory fakes that don't enforce CHECK constraints, so nothing caught it.

The fix:

- New migration `20261225100000-database-config-vault-refs` also allows `vault:`. Its `down()` refuses to run while any configuration uses a vault password.
- `EXPECTED_SCHEMA_VERSION` moves to it.
- `tests/unit/schemaConstraints.test.ts` checks the newest definition of the constraint against every reference kind the secret box accepts. It fails when the fix migration is removed (checked).

The status and kind lists of the other constraints were compared with the values the code writes, and they match.

### Verified

- Mutation checks on the docs test: 7 of 7 caught. The breaks were:
  - a documented endpoint that doesn't exist;
  - an endpoint dropped from the docs;
  - a missing step-up marking;
  - a migration missing from the schema doc;
  - a variable missing from the environment doc;
  - a broken link;
  - a broken anchor.
- **Unit suite after Phase 10:** 231 files passed and 3 skipped; 3,445 tests passed and 15 skipped. Whole-project `tsc` is clean, and so is eslint on the changed files.
- Nothing was run against a real database, AWS account or browser. The opt-in real-database tests have still never run.

### Needs you

- Deploy `20261225100000` along with the other migrations, then run `npm run db:migrate:org -- <id>` for any dedicated database (the expected schema version moved).
- Recommended: give CI a second database and the three `TEST_*` variables, so the opt-in real-database tests run on every push. The vault constraint bug is the kind of defect only they would catch.

### Follow-up: real-database tests in CI (2026-12-18)

The four opt-in real-database tests now run in CI (`.github/workflows/ci.yml`) on every push and pull request. These are `tenantIsolation.db`, `dedicatedDatabase.db`, `dbMigrationRoundTrip.db` and the `modelRegistration` column check.

How it works:

- `scripts/ci-create-test-databases.js` creates three disposable databases on the workflow's own Postgres service. It refuses a non-local host, or a name without "test".
- Two of them are migrated.
- The job sets `TEST_DATABASE_URL`, `TEST_DEDICATED_DATABASE_URL` and `TEST_MIGRATION_DATABASE_URL`, plus `INFRA_ALLOW_LOCAL_TARGETS=1` on the Vitest step.

They gate the build like any other test.

Checked locally:

- The full suite with CI's environment (minus the test databases): 231 files passed, 3 skipped. This means the new variables change nothing for the other tests.
- The script's five refusal paths.
- The workflow YAML parses with the new steps in place.

**They have not run yet:** no Postgres is available on this machine, so the first CI run will be their first real run.

## 19. Phase 11 status — security gaps (2026-12-18)

Phase 11 closes four gaps that `docs/enterprise/security.md` listed as known.

### What was built

- **Each authenticator code works only once.**
  - Migration `20261226100000-platform-totp-replay.js` adds `platform_users.totp_last_step`.
  - Sign-in (`auth/verify`) and step-up (`auth/step-up`) now find which 30-second step the code belongs to (`matchTotpStep`). They then claim it with one conditional `UPDATE … WHERE totp_last_step IS NULL OR totp_last_step < :step`.
  - A second use of the same code, or of an older one, gets a 401 and counts toward the lockout. It is audited as "code reused".
  - Setting up two-factor again, or an admin reset, clears the stored step.
- **A cut-off tail of the audit log can be detected.**
  - `lib/platform/auditCheckpoint.ts` handles the checkpoint, written `<seq>:<64 hex>`.
  - Each run of `POST /api/platform/audit/verify` returns the current checkpoint.
  - The route also accepts a saved checkpoint and checks two things: that the entry is still there, and that it still has the same hash.
  - The server writes an `[audit-head]` line to its logs once a day, so a copy exists outside the database.
  - The integrity panel shows the checkpoint with a Copy button and takes a saved one.
- **`db:migrate:org` uses each organization's own TLS settings.**
  - The child migration process now gets the organization's `tls_mode` and its CA from the vault, through the new pure function `childDatabaseEnv`.
  - It no longer inherits the shared database's CA.
  - An unknown mode stops the run.
- **Script nonces (CSP).**
  - The new `CSP_SCRIPT_NONCE=on` setting, off by default, makes `proxy.ts` create a fresh nonce for every page request.
  - The policy is sent as `script-src 'self' 'nonce-…' 'strict-dynamic'`, so `'unsafe-inline'` is gone for scripts.
  - The policy goes both on the request, which is where Next reads the nonce for its own scripts, and on the response.
  - The root layout calls `connection()`, so pages render per request.
  - `CSP_MODE` still decides report-only or enforce.

### Verification

- **Unit suite:** 231 files passed and 3 skipped; 3,465 tests passed and 15 skipped. Whole-project `tsc` is clean, and so is eslint on every changed file.
- **securityHardening tests:** grew from 42 to 57. The nonce tests parse the policy with Next's own `getScriptNonceFromHeader`.
- **Mutation checks:** 14 of 14 caught. Each change below made at least one test fail:
  - the claim allows the same step (`<` changed to `<=`);
  - the claim result is ignored;
  - step-up skips the claim;
  - sign-in skips the claim;
  - a new secret keeps the old step;
  - the code window is widened;
  - a missing checkpoint entry is ignored;
  - the checkpoint hash is not compared;
  - the shared CA leaks into the organization's migration;
  - the organization's TLS mode is not passed;
  - the static full policy is kept when nonces are on;
  - `'unsafe-inline'` is kept next to the nonce;
  - the nonce is not put on the request;
  - the layout no longer forces dynamic rendering.

### Limits

- **Sign-in then step-up:** if you sign in and then need step-up within the same 30 seconds, you have to wait for the next code.
- **Nonces disable static pages:** with nonces on, every page is rendered per request, so public pages lose static rendering.
- **Styles still allow inline:** styles keep `'unsafe-inline'`, because nonces don't cover `style=""` attributes.
- **Checkpoints only cover what was saved:** a checkpoint detects a cut-off tail only back to the last checkpoint someone saved, or the last one kept in the server logs.
- **Not tried for real:** none of this has run against a real database, browser or authenticator app.

### Needs you

- **Migrations:** deploy migration `20261226100000`, then run `npm run db:migrate:org -- <id>` for each dedicated database (the expected schema version moved).
- **Nonces:** on staging, set `CSP_SCRIPT_NONCE=on` with `CSP_MODE` left at report-only, rebuild, and watch for violation reports. Then switch to enforce and rebuild again. Both values are fixed at build time.
- **Checkpoints:** save audit checkpoints somewhere outside the system, and keep the server logs that carry the `[audit-head]` lines.

## 20. Phase 12 status — shared rate limits (2026-12-18)

Phase 12 closes the known gap "rate limits and lockouts are kept in memory, per process". Before it, a restart cleared every lockout, and two app instances each allowed the full limit.

### What was built

- **One store, `lib/platform/rateLimits.ts`,** with `RATE_LIMIT_STORE`:
  - `database` (default): the new table `platform_rate_limit_hits` (migration `20261227100000`), in the shared database.
  - `memory`: the old per-process behaviour.
  - Any other value refuses (fail closed), and so does a database error.
- **Atomic, all-or-nothing slots.**
  - `takeRateLimitSlots(keys, rule)` locks each key with `pg_advisory_xact_lock`, always in the same order, inside one transaction.
  - It then counts that key's attempts inside the window and inserts one row per key, but only if every key is under its limit.
  - The returned ticket can `release()` its own attempt or `clear()` the keys.
- **No personal data in the table.** Each key is stored only as its SHA-256, and a CHECK (`^[0-9a-f]{64}$`) refuses anything else.
- **Pruning.**
  - The server deletes rows older than a day every hour (`instrumentation.ts`), and reports a bad `RATE_LIMIT_STORE` at startup.
  - Taking a slot also deletes that key's rows that have left its window.
- **Moved onto it:**
  - **Platform sign-in, two-factor and step-up** (`beginPlatformAttempt` in `lib/platform/viewer.ts`, replacing `platformLoginLocked` / `recordPlatformLoginFailure` / `clearPlatformLoginFailures`).
  - **The organization's infrastructure actions** (`takeActionSlot`, now async).
  - **The public demo-request form.**
- **A race closed along the way.**
  - Before, the lockout was checked, then the password was verified, then a failure was recorded, so parallel guesses all passed the check.
  - Now the attempt is counted before the check: ten parallel wrong passwords reach the password check exactly five times.
  - A failure stays counted; the "Successes" rules below say what happens otherwise.
- **Successes** keep the old meaning:
  - A right password resets the account's count, as before.
  - A right sign-in code gives its attempt back.
  - Step-up gives the attempt back for anything but a wrong password or code, and a confirmed code resets the count.

Organization sign-in already counted failures in `login_history` in the database, and is unchanged. The CSP-report log limit is still per process; it only affects logging and is listed as a known gap.

### Verification

- **Unit suite:** 232 files passed and 4 skipped; 3,493 tests passed and 20 skipped. The new skipped file is `rateLimits.db` without a database. Whole-project `tsc` is clean, and so is eslint on every changed file.
- **`rateLimits.test.ts` (28 tests).** It runs both stores against the same cases:
  - the window;
  - all-or-nothing across keys;
  - release and clear;
  - twelve parallel takes getting exactly the limit.

  For the database store, against a fake that records the SQL, it checks:
  - the lock order before the count, in one transaction;
  - that no statement carries a raw email or IP;
  - fail-closed on error;
  - pruning and the hourly timer;
  - a restart, and a second instance, still seeing the counts.

  Route tests cover login (parallel burst, reset on success), two-factor, step-up and the demo form.
- **`rateLimits.db.test.ts`** (real Postgres, runs in CI with `TEST_DATABASE_URL`) checks:
  - twenty parallel takes get exactly 5;
  - keys in opposite orders don't deadlock;
  - release and pruning work;
  - the CHECK refuses a raw key.
- **Mutation checks: 15 of 15 caught.** Each change below made at least one test fail:
  - the database store allows one over the limit;
  - the memory store passes if any key has room;
  - no advisory lock;
  - raw keys stored;
  - a bad store value falls back to memory;
  - the default is memory;
  - release does nothing;
  - pruning deletes recent rows;
  - the prune timer starts twice;
  - login success keeps the count;
  - two-factor success counts;
  - step-up never gives back;
  - a step-up wrong password is not counted;
  - the demo form is unlimited;
  - the action limiter always passes.

### Limits

- **The real locking is unproven until CI runs.** The fake runs transactions one at a time, so "no advisory lock" is caught by the SQL-order check there, not by real contention. Real contention is `rateLimits.db.test.ts`, which hasn't run locally (no Postgres).
- **Every limited request now makes a small database transaction.** That's fine at sign-in volumes.
- **The migration comes first.** Without `20261227100000` applied, the default store makes every Platform sign-in fail until the table exists.

### Needs you

- **Migrations:** deploy migration `20261227100000` with or before this code, then run `npm run db:migrate:org -- <id>` for each dedicated database (the expected schema version moved).
- **`RATE_LIMIT_STORE`:** leave it empty in staging and production. Use `memory` only for a one-process development server without the migration.

## 21. Phase 13 status — Module Master add-on prices (2026-12-18)

The Module Master has stored an add-on list price per module since Phase 2 (`platform_modules.price_monthly`), but nothing used it. A module created in the Module Master couldn't be sold as an add-on at all: the add-on picker offered only built-in features and custom catalog items. Priced module grants were already billed (Phase 3, §11).

### What was built

- **A new add-on key, `module:<key>`,** for a Module Master module that isn't a built-in feature. Built-in features keep selling by their own key from Add-ons, so nothing is offered twice.
- **Offered on every organization's plan control** (`moduleAddOnItems`), at the module's list price per month (flat):
  - only live, `platform` or `shared` modules with a list price;
  - a module built for one organization is billed through its customization, as before;
  - a deprecated module is no longer offered, but an organization that has it keeps it.
- **Stored like any add-on.** The agreed price goes into `profile.addOns`, editable per organization. Later list-price changes don't touch it.
- **It unlocks the module.** Entitlements read `module:<key>` add-ons as the source "Add-on", and a non-module add-on unlocks nothing.
- **Billed as an `Add-on: <name>` line** on the monthly subscription invoice, with GST on top through the existing invoice totals. It is billed only while the organization can use the module (`notBilledModuleAddOns`):
  - an archived or draft module, one restricted for the organization, one missing a dependency, or one gone from the Module Master is left out;
  - the reason is shown under the "Next month's invoices" preview (`notBilled` in the infrastructure-billing response);
  - if entitlements can't be read, the preview and the invoice are refused, rather than charging for a module the organization may not have;
  - entitlements are read only when the organization holds such an add-on.
- **Never charged twice:**
  - a module in the plan can't also be an add-on;
  - a priced grant for a module already billed as an add-on is skipped. This also applies to built-in feature add-ons, which before this were billed twice.
- **Screens:**
  - the plan control labels these "Module Master list price" and links to the Module Master;
  - the Module Editor explains what the price does;
  - Add-ons (the catalog page) doesn't list them, since they are priced in the Module Master.
- **Invoices already drafted or issued are not changed.** Only new generation reads the new rules.

### Verification

- **Unit suite:** 234 files passed and 4 skipped; 3,513 tests passed and 20 skipped. Whole-project `tsc` is clean, and so is eslint on every changed file.
- **`moduleAddOns.test.ts` (16 tests):**
  - keys;
  - which modules are offered;
  - bill and plan-control rules;
  - lines, skips and double-charge rules;
  - every not-billed reason;
  - the real entitlement store on a fake database, where a `module:` add-on unlocks the module and nothing else.
- **`moduleAddOnBilling.test.ts` (4 tests),** end to end through `billing.ts`:
  - the drafted invoice has the add-on line, and the priced grant isn't charged again;
  - with a registered seller, 2,500 becomes 2,950 with 18% GST;
  - a blocked module is left out and the reason is shown;
  - an entitlement failure refuses the invoice;
  - entitlements aren't read without such an add-on.
- **Mutation checks: 14 of 14 caught.** Each change below made at least one test fail:
  - a built-in sold again as `module:`;
  - an org-specific module offered;
  - an archived module offered;
  - a deprecated module still offered;
  - the list price ignored;
  - a plan module also billed as an add-on;
  - the plan control accepting a plan module;
  - a blocked add-on billed;
  - a grant double-billed;
  - an unentitled module billed;
  - a missing module billed;
  - the entitlement check skipped;
  - an entitlement error swallowed;
  - the add-on unlocking nothing.

### Limits

- **GST needs a GSTIN.** Without the seller's GSTIN in the GST settings, no GST is added, which is an existing rule.
- **Restricted modules can still bill through a grant.** If a module add-on is left out because the module is restricted and there is also a priced grant for it, the grant is still billed. That is the existing grant behaviour. *(Closed in Phase 15, §23.)*
- **Live prices only.** The preview and the generator price from today's add-ons and entitlements, as before (§11).
- **Not tried for real:** no browser or real database run.

### Needs you

- **Nothing to migrate.** No migration and no new setting.
- **To sell a module:** give it a list price in the Module Master and keep it active, then tick it on the organization's plan control.

## 22. Phase 14 status — removing retained shared rows (2026-12-18)

> **Removed (§29).** This feature was taken out to keep the app to what was asked for. The text below is history only.

After a cut-over (§14), an organization's rows stayed in the shared database, read-only, forever. The brief rules out deleting customer data automatically, so Phase 14 adds a deliberate, owner-only removal after the 14-day rollback window. It is never automatic and never scheduled.

### What was built

- **Preview (`previewPurge`)** changes nothing. Per table it lists the shared rows that would be removed, and the dedicated database's rows now and at cut-over. It reports every reason it can't go ahead:
  - the window is still open, or its end date can't be read (fail closed);
  - `DEDICATED_DATABASES` is off;
  - the shared rows aren't held read-only (`source_retained`) for this migration;
  - the dedicated configuration isn't active;
  - the dedicated database can't be reached or is behind on schema;
  - a table that had rows at cut-over is now empty in the dedicated database;
  - the shared rows changed since cut-over (checksums against the ones verified at cut-over).
- **Removal (`startPurge`):**
  - It needs the previewed row count to still match, and claims the migration with one conditional `UPDATE` (`claimPurge`, step `retaining_source` → `purging`). So two requests can't both run, and a rollback can't start meanwhile: rollback now refuses while `purging`, and re-reads under the row lock.
  - Every check runs again after the claim.
  - Then all of the organization's shared rows go in **one transaction** (`deleteOrgRows`, with FK actions suspended when global rows point in, as rollback does).
  - It checks none are left, then marks the migration **`completed`** (step `source_purged`) and keeps the `source_retained` lock, so nothing of the organization can be written to the shared database again.
  - From then on there is no rollback.
- **Failures:**
  - Nothing removed: back to `retaining_source`, with the error shown.
  - Rows removed but the record not finished: it stays `purging`. After 10 minutes a new preview (0 rows) and removal only finish the record.
- **Route** (`POST …/migration/[migrationId]`), owner-only with step-up:
  - `{ action: "purge_preview" }`;
  - `{ action: "purge", confirm: <organization slug>, expectedRows }`, refused (`400`) without the exact slug or a whole row count.
  - It is audited at the start, then again with the outcome ("removed" or "removal failed", with the reason) once the background run ends.
- **Screen.** The **Data migration** card, after the window:
  - shows "Preview removing the shared copy", then the per-table preview and the reasons it can't go ahead;
  - once nothing stops it, asks for the organization's short name and a final confirmation;
  - polls while removing, and labels the result "Completed — shared copy removed".

  The server works out whether the window is over, so the page reads no clock while rendering.
- **Migration `20261228100000-migration-source-purge`** adds `completed` to `dm_status_check`. Its `down()` refuses while any migration is completed. The schema version moved.

### Verification

- **Unit suite:** 235 files passed and 4 skipped; 3,531 tests passed and 20 skipped. Whole-project `tsc` is clean, and so is eslint on every changed file.
- **`dbMigrationRunner.test.ts`** (10 → 18). The new cases cover:
  - the full removal (preview, a wrong count refused, every row removed, `completed`, the lock kept, the dedicated copy untouched, no rollback or second removal afterwards);
  - each refusal;
  - one-at-a-time;
  - re-checking after the claim;
  - a failed removal that changes nothing and can then succeed;
  - removed-but-unfinished finished by a retry.

  Its fake control-plane transaction now rolls back on error, as Postgres does.
- **`migrationPurgeRoute.test.ts` (10 tests):**
  - step-up and organization ownership;
  - preview without audit;
  - slug and row-count validation;
  - the start, success and failure audits;
  - a 409 with the reason;
  - the claim SQL, word for word;
  - the migration's `up` and `down` (refusal while completed).
- **Mutation checks: 17 of 17 caught.** The first run missed "no re-check after the claim", so a test was added where the dedicated database disappears between the preview and the run. Every check, the claim, the rollback guard, the retry state, the kept lock, the slug and count validation, and the failure audit are each covered.

### Limits

- **Never run on real Postgres.** The removal uses the same `deleteOrgRows` as rollback, which has only run against fakes. The opt-in `dbMigrationRoundTrip.db` test (in CI) doesn't cover the removal. *Phase 16 (§24) adds the removal to that test.*
- **Large removals.** The removal runs in the request process via `after()`, in one transaction. For a very large organization this is one long transaction on the shared database.
- **Strict empty-table check.** A table legitimately emptied in the dedicated database since cut-over blocks the removal. Look first. If it is intended, the rows can be removed by hand after a backup.
- **No backup is taken.** Take one if your retention policy needs it.

### Needs you

- **Migrations:** deploy migration `20261228100000`, then run `npm run db:migrate:org -- <id>` for each dedicated database (the expected schema version moved).
- **Before the first real removal,** rehearse a move and a removal on staging, on a real Postgres.

## 23. Phase 15 status — priced grants follow entitlements (2026-12-18)

Phase 13 stopped charging a Module Master add-on while the organization can't use the module, but a priced module grant (Phase 3, §11) was still billed in the same situation. For example, an owner restricts a module that also has an assigned grant at ₹900, and the ₹900 kept appearing on every monthly invoice.

### What was built

- **`notBilledGrants(grants, entitlements)`** (pure, `invoiceRules.ts`) applies the same rule and the same reasons as add-ons, through one shared helper. A priced grant is left out while its module is:
  - restricted for the organization;
  - archived or a draft;
  - built for another organization;
  - missing a dependency;
  - gone from the Module Master.
- **`subscriptionLines`** takes the result and skips those grants. Every other grant is billed as before.
- **`previewSubscription`:**
  - reads the organization's entitlements whenever it has a priced grant or a Module Master add-on;
  - refuses the preview and the invoice if they can't be read;
  - adds skipped grants to `notBilled` as `grant:<key>`, named "<Module> (priced grant)". The infrastructure-billing panel already lists `notBilled`, so the reason shows there with no screen change.
- **Behaviour change from Phase 13.** When a Module Master add-on is left out because its module can't be used, a priced grant for the same module is now left out too, instead of being billed in its place.
- **Existing invoices are not changed.**

### Verification

- **Unit suite:** 235 files passed and 4 skipped; 3,537 tests passed and 20 skipped. Whole-project `tsc` is clean, and so is eslint on the changed files.
- **New tests:**
  - an entitled grant is billed;
  - each of the five blocked reasons leaves the grant out with its reason;
  - only the blocked grant is left out, and the drafted invoice carries the rest with 18% GST (₹1,400 → ₹1,652);
  - an entitlement failure refuses the invoice;
  - pure tests of `notBilledGrants` and the line skip.
- **Updated Phase 13 tests:** a blocked add-on's grant is no longer billed instead, and entitlements are read when there is a priced grant.
- **Mutation checks: 7 of 7 caught.** Each change below made at least one test fail:
  - a blocked grant billed;
  - an empty skip list;
  - a missing module billed;
  - grants alone not triggering the entitlement read;
  - entitlements always read;
  - skips not passed to the lines;
  - the preview hiding skipped grants.

### Limits

- **Live entitlements only.** Billing reads today's entitlements, as before. A module restricted part-way through the month is left off the whole month's invoice. There is no proration.
- **Not tried for real:** no browser or real database run.

### Needs you

Nothing to deploy beyond the code: no migration and no setting.

## 24. Phase 16 status — the removal in the real-Postgres round trip (2026-12-18)

> **Removed (§29).** This feature was taken out to keep the app to what was asked for. The text below is history only.

Phase 14's removal of the retained shared rows had only run against fakes. `tests/unit/dbMigrationRoundTrip.db.test.ts` now runs it on PostgreSQL as well. CI runs that file on every push and pull request (§18).

### What was built

After the existing round trip (shared → dedicated → changed → back to shared), five more tests run in order:

1. **Moved again.** The organization is copied to the dedicated schema again (7 rows), and the checksums match. The test then records the cut-over in an in-memory control plane: status `cut_over`, the `source_retained` lock, the cut-over checksums, and a window that has ended.
2. **Preview.** It runs the real `previewPurge`:
   - while the window is open, it names only the window;
   - after a shared row changes, it names `users` as drifted, using the real checksums;
   - with the row changed back, nothing blocks it, and it reports 7 rows with the right count per table.
3. **Emptied table.** A table emptied in the dedicated schema makes `startPurge` refuse with the reason. Nothing is deleted and the record is unchanged. The row is then restored.
4. **Removal.**
   - A stale count (6) is refused.
   - The real `startPurge` with 7 runs the real `runPurge`: `deleteOrgRows` in one transaction with foreign-key actions suspended, then the leftover count. It removes 7 rows.
   - Afterwards:
     - no organization rows are left in the shared tenant tables;
     - the other organization's users and leaves, the global `festivals` row (still pointing at its original creator) and the control-plane invoice are untouched;
     - the dedicated checksums equal the cut-over ones;
     - the record is `completed` / `source_purged`, the `source_retained` lock is kept, and no errors are logged.
5. **Second removal.** Both the preview and the removal refuse it.

**What is real and what is not:**

- **Real:** the two databases (two schemas, as before), reached through the real `Conn`, and the runner's purge code.
- **In memory:**
  - the migration record, the write lock and the database configuration;
  - `claimPurge`, `setWriteLock` and the rest of `migrationStore`;
  - the connection test, which reports the expected schema version.

So the control-plane SQL is still covered only by the word-for-word SQL test from Phase 14. This test doesn't run it.

### Verification

- **Not run here:** there is no PostgreSQL or Docker on this machine, so the file is skipped locally. Its first real run will be in CI, against `matrixiq_roundtrip_test`. If it fails there, the CI log is the result to look at. Nothing here claims it passes.
- **Local checks:**
  - unit suite: 235 files passed and 4 skipped; 3,537 tests passed and 25 skipped (the 5 new tests are skipped locally);
  - the file loads with its mocks;
  - whole-project `tsc` and eslint on the file are clean.
- **No mutation checks.** They need the database to run.

### Limits

- **The control-plane SQL is not in this test.** The claim, the record update and the kept lock run against the in-memory store. *Phase 17 (§25) runs them on a real database.*
- **The database role.** The removal needs a role that can suspend foreign-key actions (`session_replication_role`). CI's service user is a superuser, as the existing rollback step already needs. A production shared database whose role can't do that refuses the removal, by design.

### Needs you

Push and look at the CI run's `dbMigrationRoundTrip.db` result. There is nothing to deploy: it is a test change only.

## 25. Phase 17 status — the migration control plane on a real database (2026-12-18)

> **Trimmed (§29).** The removal and backup checks described below were taken out with those features; the create, cut-over and lock checks remain.

Until now the migration control plane had only run against in-memory fakes. That covers the `migrationStore` SQL and the runner's control-plane transactions (cut-over, removal claim, completion). The Phase 14 test only compared the claim SQL text word for word. The new `tests/unit/migrationControlPlane.db.test.ts` runs it all on PostgreSQL, with no mocks.

### What was built

- **Where it runs:** against `TEST_DATABASE_URL`, the migrated app schema CI already builds. It has the same refusals as `tenantIsolation.db`: the database name must contain "test", and it must not be the app's database.
- **Setup:** one test organization, a `ready` dedicated configuration (a secret *reference*, `env:…`, never a password) and one lead row. Everything is removed afterwards by deleting the organization, which cascades.
- **The "dedicated" database is the same test database.** This test is about the control plane; the data plane is `dbMigrationRoundTrip.db` (§24).
- **Seven tests, in order:**
  1. **Create and record.** `createMigration` in a transaction. `updateMigration` writes the status, step, plan and both checksums (jsonb) and `rows_copied` (bigint), and they read back the same. `logMigration` stores the details as jsonb, and `listMigrationLogs` returns the entry.
  2. **One open move.** A second open move for the organization is refused by the partial unique index, and `openMigration` returns the first. An unknown status is refused by the CHECK.
  3. **The real `cutOver`.** In one transaction:
     - the configuration becomes `active` and its version goes 3 → 4;
     - the record becomes `cut_over` / `retaining_source` with equal checksums;
     - `retain_until` is 14 days ahead, computed by the database;
     - the lock becomes `source_retained` for this migration.
     A second cut-over is refused.
  4. **The real `claimPurge`.**
     - It claims once; the second claim is refused.
     - A retry of a recent claim is refused, and the real `startRollback` refuses while the claim is held.
     - Once `updated_at` is an hour old, the retry claims it.
     - An unknown id claims nothing.
  5. **Window open.** While the window is open, the real `previewPurge` names it and `startPurge` refuses. Nothing changes.
  6. **Removal.** After the window, the preview reports 1 row. `startPurge(1)` removes the lead in one transaction, with foreign-key actions suspended. Afterwards:
     - the record is `completed` / `source_purged`, with `finished_at` set and no error;
     - the lock is still `source_retained`, with the new reason;
     - no error is logged;
     - `completed` is not an open move, so `openMigration` returns nothing;
     - a second removal and any claim are refused.
  7. **Clear lock.** `clearWriteLock` removes the lock.
- **Also changed:** the comment in `dbMigrationRoundTrip.db` and the CI comment now point at this file, and `testing.md` lists it.

### Fixed: Phase 16's test file encoding

Phase 16's edit to `dbMigrationRoundTrip.db.test.ts` was written in the Windows default encoding, so its new `§`, `…` and `é` were stored as cp1252 bytes in an otherwise UTF-8 file. On real Postgres, the drift test's `UPDATE … WHERE email = 'émile@acme.example'` would have matched no rows and failed. The file was repaired byte by byte: the original lines are unchanged against git, and every changed file was checked to be valid UTF-8.

### Verification

- **Not run here:** there is no PostgreSQL or Docker on this machine, so the file is skipped locally. Its first real run will be in CI. Nothing here claims it passes; the CI log is the result.
- **Local checks:**
  - unit suite: 235 files passed and 5 skipped; 3,537 tests passed and 32 skipped (the 7 new tests are skipped locally);
  - whole-project `tsc` and eslint on the file are clean.
- **No mutation checks.** They need the database to run.

### Limits

- **The removal's real foreign keys.** The removal reads the full app catalog, so `buildCopyPlan` and the foreign-key relaxation run against the real schema. If the app schema has a table the plan can't classify, this test will show it in CI. That is a real finding, not a test fault.
- **Not covered here:** the forward copy (`startMigration`'s validation and copy against a separate database) and a rollback that completes. Their data-plane SQL is in the round trip; their control-plane writes use the same store functions tested here. *Phase 20 (§28) runs both end to end.*

### Needs you

Push and look at the CI run's `migrationControlPlane.db` and `dbMigrationRoundTrip.db` results. It is a test change only: no migration and no setting.

## 26. Phase 18 status — a backup before removing retained shared rows (2026-12-18)

> **Removed (§29).** This feature was taken out to keep the app to what was asked for. The text below is history only.

Phase 14's removal deleted the retained shared rows with no copy kept: "take a backup first if your policy asks" was left to the operator. Now the removal writes its own encrypted backup of every row it is about to delete, and checks it, before deleting anything.

### What was built

- **Order in `runPurge`:** claim → every check again → **backup** (export → encrypt → write to S3 → read back → same SHA-256 → decrypt → row counts equal the preview's) → record it on the migration → remove in one transaction (the removed count must equal the backup's) → `completed`. Any failure before the delete leaves every row and the step goes back to `retaining_source`. A retry that only finishes the record takes no second backup.
- **Where it goes:** S3 only.
  - The organization's own writable storage if it has one, otherwise the shared bucket (`AWS_S3_BUCKET` and its credentials).
  - Database file storage is not used: it would put the copy back into the shared database, or, routed, into the dedicated database it is a backup for.
  - The key is `orgs/<id>/platform/migration-backups/<migration>/<time>.mxbak`, in the reserved `platform/` folder, which `putFile` refuses and `getFile` never serves. So employees can neither read nor overwrite it through `/api/uploads`.
  - Writes to the organization's own storage carry its SSE settings and expected bucket owner, as for its files.
- **Encryption (`backupBox.js`, CommonJS, shared by the app and the tool):**
  - AES-256-GCM over gzip(JSON), with the app vault keyring (`INFRA_VAULT_KEYS`): the first key seals, any listed key opens.
  - The additional data binds it to its migration and organization, so editing the header to pass one organization's backup off as another's fails decryption.
  - The rows are PostgreSQL's own `row_to_json` text per batch, never parsed into JavaScript numbers, so bigints, numerics, timestamps and bytea come back exactly.
- **Preview:** `backupTo` names where it will go. It refuses, with the reason, when there is no S3 storage, the vault isn't configured, the keyring is malformed, or the storage can't be determined.
- **Record:** migration `20261229100000` adds `database_migrations.backup` (jsonb). It holds the store, bucket, region, key, bytes, SHA-256, rows (total and per table), vault key id and time. No credentials, no rows. `down()` refuses while any migration records a backup. `EXPECTED_SCHEMA_VERSION` moved.
- **Audit and UI:**
  - The completion audit carries the backup's bucket, key, SHA-256 and rows.
  - The Infrastructure tab says where the backup will go before the removal, and shows the recorded one afterwards.
- **Restore:**
  - `restoreBackup` in `backupBox.js` restores in one transaction the caller owns: parents first, foreign-key checks suspended where the role allows, sequences moved on, and the counts checked afterwards. It refuses a database that already has rows of the organization.
  - `scripts/migration-backup.js` runs it with `inspect`, `decrypt --out` and `restore --database-url-env NAME --organization <id>`. It takes no URL on the command line and redacts connection strings in errors.
  - The steps are in operations.md, "Restoring removed rows from the backup".
- **One insert implementation:** the copier's `insertSql` now delegates to `backupBox.insertFromJsonSql`, so copy and restore build rows the same way.

### Verification

- **Unit suite:** 236 files passed and 5 skipped; 3,559 tests passed and 33 skipped (the real-database tests). Whole-project `tsc` is clean, and so is eslint on the changed files.
- **New `migrationBackup.test.ts`:**
  - **Format:** seal and open byte for byte, with a bigint and numeric beyond JavaScript's precision kept. No readable rows in the stored bytes.
  - **Keys:** an old key in the keyring opens; a missing key is named.
  - **Tampering refused:** a flipped ciphertext bit, a header re-pointed at another organization, a wrong expected organization, a non-backup file, a damaged header, a count mismatch.
  - **Restore:** parents-first order with batches passed untouched; foreign keys relaxed, with a fallback when the role refuses; sequences moved on; existing rows refused before any write; missing rows after the restore fail it; one transaction.
  - **Export:** batched (501 rows → 2 batches) under the canonical session.
  - **Write and check:** write → read back → verify, with a wrong count, corrupted read-back, lost object or missing key each refused.
  - **Location:** the key sits in the reserved folder.
  - **Tool:** argument checks (a URL instead of a variable name is refused), `inspect` without rows, `decrypt`, and refusals before connecting.
  - **Migration:** `up` and `down`.
- **`dbMigrationRunner.test.ts`:**
  - the backup is taken once, of every row, while they are all there, with the vault key, and recorded and logged before "Removing";
  - no storage, unusable storage, no key or a malformed keyring each block the preview and the removal;
  - a failed backup leaves every row and the state back at retaining, then succeeds once fixed;
  - storage gone between the preview and the run stops it before the backup;
  - a finishing retry takes no second backup.
- **Real Postgres (CI only; not run here):**
  - `dbMigrationRoundTrip.db` now restores the backup into the shared schema after the removal. Every table's checksum must equal the cut-over one; the values and sequences are checked, and a second restore is refused.
  - `migrationControlPlane.db` checks the backup is recorded in the real `backup` column.
- **Mutation checks: 18 of 19 caught, and 1 equivalent.** Each of these made a test fail: the backup skipped, not recorded, or sealed without keys; no storage, no key, a storage error or a keyring error not blocking; the run-time storage re-check; the expected organization and the additional data not checked on open; a restore over existing rows; no count after a restore; recorded counts not checked; sequences not moved; the read-back hash not compared; a missing read-back ignored; the count not compared with the preview; the export outside the canonical session. The first run missed the run-time storage re-check (masked by the re-inspection), so a test was added where storage disappears after both inspections; the sequence mutation was first written invalidly and re-run. **Equivalent:** removing the decrypt-after-read-back changes nothing a test can see, because the SHA-256 comparison already proves the bytes are the ones just sealed with the first key. It is kept as a second check that the keyring opens what was stored.

### Limits

- **Memory.** The backup is built in memory: the whole organization's rows, gzipped, in one object. Very large organizations, or many large `file_objects` rows, need a streamed multipart upload, which is not built. *Phase 19 (§27) streams it: the format, upload, read-back and restore described here were replaced.*
- **Key rotation.** `npm run vault:rekey` re-seals database secrets, not backups in S3. Keep an old key in `INFRA_VAULT_KEYS` as long as a backup sealed with it must stay readable; its key id is recorded on the migration.
- **Retention.** No expiry is set on the object. Use an S3 lifecycle rule on the prefix if your policy needs one.
- **Restore is a tool, not a button.** Restoring doesn't change routing or write locks; operations.md says what to decide first.
- **Not tried against real S3:** no AWS account here. The S3 path is the same `s3Put`/`s3Get` the attachments use; the backup logic is tested against an in-memory store.

### Needs you

- **Deploy migration `20261229100000`,** then run `npm run db:migrate:org -- <id>` for each dedicated database (the expected schema version moved).
- **`INFRA_VAULT_KEYS` and S3 storage** (the organization's own, or the shared bucket) must be set before any removal; without them it is refused.
- **Rehearse on staging** against a real bucket: a removal, then `inspect` and a `restore` into a scratch database.

## 27. Phase 19 status — the backup before removal, streamed (2026-12-18)

> **Removed (§29).** This feature was taken out to keep the app to what was asked for. The text below is history only.

Phase 18 built the backup in memory: the whole organization's rows, gzipped and encrypted, in one buffer. That put a ceiling on the size of an organization whose shared copy could be removed. Now every step streams, one batch of rows at a time, end to end.

### What was built

- **Format, replacing Phase 18's.** Phase 18 was never committed or deployed, so no backup in its format exists; there is no compatibility path.
  - The file is `MXIQBAK1`, a header, the ciphertext, then the 16-byte GCM tag *last*, because a stream only knows the tag at the end.
  - Inside, gzipped, is one JSON record per line: a header record (ids, time, cut-over checksums, the table list), then per table `t`, batches `b` and `e` with its row count, then a final `done` with the totals.
  - A batch is still PostgreSQL's own JSON text, never parsed into JavaScript numbers. Encryption and its bindings are unchanged: AES-256-GCM, the app vault keyring, and the additional data tied to the migration and organization.
- **Reading (`openRecords` / `readBackup` in `backupBox.js`)** decrypts as it goes. It checks the structure:
  - tables in the header's order;
  - no batch outside a table;
  - each table's count;
  - the final total;
  - nothing after the end;
  - a missing end means incomplete.
  It resolves only after the tag has verified at the end. A file cut anywhere, a changed bit, a changed tag or a re-pointed header is refused. When reading stops early, the source is released, so an S3 download is closed.
- **Records before the tag are provisional.** The restore runs inside the caller's transaction and commits only after the reader finishes, so a changed file rolls back whatever was inserted. The CLI's `decrypt` deletes its output if the file turns out changed or incomplete.
- **Export (`exportRecords`)** reads one batch at a time inside one canonical read transaction. The row count is checked before the final record, so a short export never gets its `done` and is never complete.
- **Upload (`fileStorage.migrationBackupStore().put`)** is an S3 multipart upload in 8 MiB parts:
  - at most one part is held in memory, and parts go up while rows are still being read (a test shows this);
  - the organization's own storage keeps its prefix, SSE-S3 or SSE-KMS, and `ExpectedBucketOwner` on every request;
  - any failure, from the export or from S3, aborts the upload, so no partial object or orphaned parts are left. The export's own error is passed on, an S3 error as `StorageUnavailableError` without credentials.
  - It needs no new dependency: the multipart commands are in `@aws-sdk/client-s3`.
- **Read-back** streams the object back, hashing it as it goes, then decrypts and checks it. The SHA-256 and size must equal what was written, and the totals must match.
- **The CLI streams too:** `inspect`, `decrypt --out <file.ndjson>` (one record per line) and `restore`.

### Verification

- **Unit suite:** 237 files passed and 5 skipped; 3,574 tests passed and 33 skipped. Whole-project `tsc` is clean, and so is eslint on the changed files. The changed test files also type-check on their own (the project's tsconfig excludes tests).
- **`migrationBackup.test.ts`** (26 tests):
  - seal and read in 7-byte pieces, with bigint and numeric text kept;
  - an old key in the keyring opens; a missing key is named;
  - refused: a flipped ciphertext bit, a flipped tag, a re-pointed header, a wrong expected organization, a non-backup file, a damaged header;
  - a file cut at several points, including inside the first 16 bytes, is named incomplete;
  - structure errors: missing end, wrong table count, wrong total, records after the end, a batch outside a table, wrong table order, a foreign header;
  - a failing records stream ends the backup with its error;
  - the source is released on early stop;
  - restore: order, untouched batches, relaxed foreign keys and the fallback, sequences, existing rows refused before any write, a changed file failing after inserts (and so rolling back in `restoreBackupInto`);
  - streaming proven: storage receives chunks before the last batch is read;
  - write, read-back and verify, with a short export storing nothing, and a corrupted, lost or keyless read-back each refused;
  - the CLI, including `decrypt` removing its output for a changed file.
- **New `backupStorage.test.ts`** (8 tests, fake S3 client):
  - 20 MiB goes up as 8, 8 and 4 MiB parts, completed in order, with the first part uploaded before the source produced its tenth chunk;
  - a small backup is one part;
  - a failing source aborts and passes its error on;
  - an S3 failure aborts and is reported without credentials;
  - the organization's storage gets its prefix, KMS settings and expected owner on every request;
  - a disabled organization store falls back to the shared bucket;
  - streamed download, and null for a missing object.
- **Real Postgres (CI only; not run here):** the round trip and control-plane tests now use a streaming in-memory store, with read-back in 64 KiB pieces. The round trip restores from the stream and requires every checksum to equal the cut-over one.
- **Mutation checks: 23 of 24 caught, and 1 equivalent.** Caught:
  - the fixed header-chunk bug reintroduced;
  - a short tag accepted;
  - a missing end, a wrong table count, a wrong total, records after the end, wrong table order, a batch outside a table;
  - the source not released;
  - the expected ids or the additional data not checked;
  - a restore over existing rows;
  - a short export given its end;
  - the read-back hash not compared;
  - the export outside the canonical session;
  - no abort on failure;
  - the whole backup buffered, or the last part dropped;
  - the organization's encryption, or the expected owner on parts, dropped;
  - writing to a disabled organization store;
  - `decrypt` leaving its output behind;
  - the restore's organization confirmation skipped.
  The first run missed the short tag: the truncation test accepted either message, and Node rejects a short tag with a different one. The test now pins "incomplete". **Equivalent:** ignoring a read-back error once the hash matched. The bytes are then exactly the ones just sealed with the same keys and a complete structure, so reading cannot fail; the check stays as defence.
- **Two bugs found while testing, both fixed:**
  - the reader never split off ciphertext that arrived with the header, which broke any file whose first chunk held everything (the CLI tests caught it);
  - `decrypt` destroyed its output stream with a write pending, which raised an unhandled error.

### Limits

- **One batch at a time.** Memory holds one batch of rows (500, or 10 for `file_objects`) and one 8 MiB part. A single very large row is still held whole.
- **80 GiB at most** (10,000 parts of 8 MiB).
- **A long read transaction.** The export keeps one read transaction open on the shared database while it uploads. The rows are write-locked, so this blocks nothing, but it lasts as long as the upload.
- **Not tried against real S3:** no AWS account here. The multipart sequence is tested against a fake client that records each command.

### Needs you

Nothing beyond §26: the same migration and settings. Rehearse once on staging against a real bucket with an organization large enough to need more than one part.

## 28. Phase 20 status — the whole move on two real databases (2026-12-18)

Until now no test ran a move end to end. The round trip (§24) uses the real copier on two schemas of one database, with the control plane in memory. The control-plane test (§25) uses the real store, but the "dedicated" database is the same database. The new `tests/unit/migrationFullFlow.db.test.ts` runs the production runner with its production dependencies, `defaultMigrationDeps`, across two real PostgreSQL databases. That means the real connection test, the real dedicated pool, the real router and the real write guard. The only change is that the wait for other processes to see a lock is set to 0, because the test runs in one process.

### What it checks, in order

1. **`startMigration`.** The dedicated database (`TEST_DEDICATED_DATABASE_URL`) passes validation against this build's schema. Every table is copied and verified: status `verified`, every checksum equal, `rows_copied` equal to the checksums' total, and the organization row copied. The shared data is left untouched.
2. **While moving.** The lock is `migrating`, and the organization's writes are refused with 423.
3. **`cutOver`.** The configuration becomes `active` (version + 1) and the lock becomes `source_retained`. A routed read sees a row changed only in the dedicated database, a routed create lands there, and a write to the shared copy is refused with 423.
4. **A completed rollback.** Status `rolled_back`. The shared database now holds the change made in the dedicated database and the new row. The dedicated database is empty, the configuration is back to `ready` (version + 1), and the lock is removed. A new write goes to the shared database, and the log records the copy back and its verification.
5. **A second move, aborted.** It copies and verifies again, including the rows added since. Aborting it empties the dedicated database, removes the lock and leaves no move open.

Each run first removes the test organization's rows from every tenant table in both databases, so a failed earlier run cannot break the next one.

### Results (run from `F:\matrix-iq`)

- `npx vitest run`: **237 files passed, 6 skipped. 3,574 tests passed, 38 skipped.** The new file is one of the skipped files: this machine has no PostgreSQL or Docker.
- `tsc` (test files): 0 errors. `eslint` on the new file: 0 problems.
- **Not run.** It runs only in CI, which already creates and migrates both databases and sets `INFRA_ALLOW_LOCAL_TARGETS=1` on the Vitest step. No change to the workflow was needed beyond its comment.

### Limits

- **Both databases are on the CI machine.** It does not test a remote network, TLS or a customer's AWS or on-premises database.
- **The removal is not in this flow.** It is covered on real Postgres by §24 (data) and §25 (control plane). Running it here would need a real S3 bucket for the backup.
- **If a table has rows for the organization but no classification,** the copy plan refuses it and the first test fails. That is the intended fail-closed behaviour, and it would show up in CI.

### Needs you

Push, then look at the CI run's `migrationFullFlow.db` result. It is a test change only: no migration and no setting.

## 29. Cleanup — back to what was asked for (2026-12-18)

You asked to keep the app simple, secure and dynamic, and to remove anything that went beyond your request. That request was:
- an organization's own database and AWS, so its data stays on its own premises;
- plans with a set number of modules, plus custom modules for a client with a one-time fee and then the normal subscription;
- the Platform super admin choosing which modules each organization gets;
- all of it secure.

### Removed

- **Removing the shared copy after a move (Phase 14, §22).** After an organization moves to its own database, its old shared rows now simply stay read-only. They are never deleted. Removed:
  - `previewPurge`, `startPurge` and `claimPurge`;
  - the `purge_preview` and `purge` actions on the migration route;
  - the "Remove shared copy" controls on the Infrastructure tab;
  - the `completed` status;
  - migration `20261228100000-migration-source-purge.js`.
- **The encrypted backup taken before that removal (Phases 18–19, §26–27).** Removed:
  - `lib/infrastructure/migration/backup.ts`, `backupBox.js` and `backupBox.d.ts`;
  - the S3 multipart upload in `lib/fileStorage.ts`;
  - the `scripts/migration-backup.js` restore tool;
  - the `backup` column (migration `20261229100000-migration-purge-backup.js`);
  - the `INFRA_VAULT_KEYS` note about backups.
  
  The copier builds its own INSERT again, with the same SQL.
- **The per-plan file storage limit (Phase 21).** Removed the `STORAGE_LIMITS` setting, the `platform_storage_usage` table and migration, the File storage card and its route, and the 413 handling.
- **Their tests:**
  - `migrationBackup`, `backupStorage`, `migrationPurgeRoute` and `storageLimits`;
  - the removal tests in `dbMigrationRunner`;
  - the removal and backup parts of `dbMigrationRoundTrip.db` and `migrationControlPlane.db`.

`EXPECTED_SCHEMA_VERSION` is back to `20261227100000-platform-rate-limits.js`. There are now twelve enterprise migrations.

### Kept, because each serves the request

- **An organization's own database and S3 storage:** routing, the move, cut-over, rollback and abort.
- **Module Master, plans, per-organization grants and restrictions.**
- **Customization requests, with the one-time fee and invoices.** Module add-on billing (Phases 13 and 15) is how a delivered custom module is then charged in the subscription.
- **Security:** the encrypted vault, two-factor and step-up sign-in, the audit chain, shared rate limits (Phase 12) and the Phase 11 fixes.
- **The CI tests of the move:** the round trip, the control plane and the full flow.

### Results (run from `F:\matrix-iq`)

- `npx vitest run`: **234 files passed, 6 skipped. 3,519 tests passed, 29 skipped.**
- `tsc`: 0 errors for the project and for the changed test files.

### Needs you

- **If migrations `20261228100000` or `20261229100000` were already applied to a database,** they are harmless left in place: one widens a status check, the other adds an empty column. To undo them anyway, run `npx sequelize-cli db:migrate:undo` twice with the previous build, before deploying this one. These files no longer exist in this build.

## 30. Move all data (database and files), both ways

**What changed**
- **Database form:** "Own database" takes one database URL (`parseDatabaseUrl`). The password goes to the vault; the URL is never stored, logged or returned.
- **Move data card** (`components/platform/OrgDataMoveSection.tsx`, `POST /infrastructure/move`): two buttons.
  - **Move all data to their storage:** the database copy (`startMigration` with `autoCutover`: it switches as soon as every table verifies) and a file copy from NANTA's bucket to the organization's (`lib/infrastructure/fileMove.ts`).
  - **Move all data back to NANTA:** the database rollback (copies any changes back, verifies, switches) and a file copy back.
  - Whatever is set up is moved, and the card says why the rest is not (`lib/infrastructure/movePlan.ts`).
- **File moves switch first, then copy.**
  - To their bucket: it is tested and activated, then every `orgs/<orgId>/…` object is copied.
  - Back: their bucket is disabled, everything is copied back, then the location is released so it is no longer read.
  - Reads look in the organization's bucket first and fall back to NANTA's, so no upload is missed and no write lock is needed. Each copy's size is checked; a re-run skips files already there.
- **Nothing is deleted** on either side, for the database or for files.
- **Bucket policy:** it now also allows `s3:ListBucket`, limited by `s3:prefix` to the organization's own folder. Moving files back needs to list them. Customers who applied the older policy must apply the new one before moving back.
- **Migration** `20261228100000-infrastructure-file-moves` (`infrastructure_file_moves`, control plane). `EXPECTED_SCHEMA_VERSION` moved to it, so each dedicated database needs `npm run db:migrate:org -- <id>` again.

**Limits**
- File moves need NANTA's files in S3 (`FILE_STORAGE=s3`). With the database backend, files are rows in `file_objects` and move with the database.
- Not tested against a real customer bucket or database here: the tests use an in-memory S3 and in-memory databases (`tests/unit/fileMove.test.ts`, `movePlan.test.ts`, `dbMigrationRunner.test.ts`).
