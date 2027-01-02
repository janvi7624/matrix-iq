# Architecture

One MatrixIQ deployment serves many organizations. For each request it settles three questions: **which organization**, **which modules** that organization may use, and **where** its data and files live. Organization-specific behaviour is data (rows in the Module Master, entitlements and infrastructure tables), never `if (org === …)` code.

The design reasoning, and the alternatives that were rejected, are in [`../enterprise-saas-audit.md`](../enterprise-saas-audit.md) §2–§7.

## Request flow

```mermaid
flowchart TD
  B[Browser] --> P[proxy.ts]
  P -->|verifies session cookie,<br/>strips client org headers,<br/>sets signed org header| R[Route handler / page]
  R --> A{Auth + permission<br/>lib/auth.ts, platformRoute}
  A --> E{Entitlement gate<br/>lib/entitlementGate.ts}
  E --> D[(db / sequelize<br/>lib/db.ts proxy)]
  D --> DR[databaseRouter]
  DR -->|org config ACTIVE| DD[(Dedicated PostgreSQL)]
  DR -->|anything else| SD[(Shared database)]
  R --> FS[fileStorage]
  FS --> SR[storageRouter]
  SR -->|location ACTIVE| OB[(Org S3 bucket)]
  SR -->|none / routing off| SS[(Shared store)]
```

1. **Organization.** `proxy.ts` verifies the session and **removes** any `x-…-org` header the client sent. It then sets the organization from the verified session and signs it with HMAC-SHA256 (`lib/tenant/orgHeader.ts`). The signature covers the paths the proxy matcher skips: there a client-made header reaches the route untouched, and only a valid signature makes the router trust it. Routes read the organization through `requestOrgId()` (`lib/tenant/requestOrg.ts`). A request body's `organization_id` is never trusted.
2. **Tenant scoping.** On the shared database every tenant query is filtered by the running organization. This is done in Sequelize hooks, with AsyncLocalStorage carrying the organization (`lib/tenant/context.ts`: `runAsOrg`, `runUnscoped`). `TENANT_SCOPING=enforce` makes a tenant query with no organization fail.
3. **Modules.** `lib/entitlements.ts` is the one place that answers "does this organization have this module?". The API gate, page and navigation checks, and background jobs all ask it.
4. **Database.** `lib/db.ts` exports `db` and `sequelize` as proxies. With `DEDICATED_DATABASES=on`, every access resolves through `databaseRouter.resolveBundle()`. With the flag off, it is the shared database, exactly as before.
5. **Files.** `lib/fileStorage.ts` asks `storageRouter` where the organization's files live. With `ORG_STORAGE_ROUTING` off, it behaves exactly as before.

## Control plane and tenant data

The **shared database** is also the **control plane**. Organizations, every `platform_*` table and every infrastructure table live there, whichever database an organization's business data is in. `lib/infrastructure/controlPlane.ts` gives a connection to it that is never routed.

**Tenant data** is every table with an `organization_id`. `lib/infrastructure/migration/plan.ts` classifies every table as tenant, global or control plane. A migration refuses to start while any table holding data it can't attribute is unclassified.

## Module entitlement engine

- **Module Master** (`platform_modules`). Each module has a key, a tier (standard / premium / custom), a status (draft / active / deprecated / archived) and an availability:
  - `platform`: anyone may be given it;
  - `shared`: a custom module NANTA offers to several organizations;
  - `org_specific`: owned by one organization.

  It also maps the module to its navigation keys and route prefixes. The default catalogue is seeded on first read from `lib/plans.ts` (`lib/moduleCatalog.ts`).
- **Plans** (`platform_plans`). A plan lists its modules. Plans can be duplicated and archived, and an archived plan stays on the organizations that already have it.
- **Organization overrides** (`organization_module_entitlements`) have the sources `assigned`, `promo`, `custom` and `restriction`. Each has a start, an optional expiry and an optional price.
- **Resolution** (`lib/entitlementRules.ts`, pure):
  - These grant a module: the plan, plus add-ons on the bill, plus active overrides.
  - A restriction removes it, whatever else grants it.
  - The module is still refused if it is not live, if it is `org_specific` and this is not its owner, or if a module it depends on is missing.
  - A module that nothing grants is refused (deny by default).
- **Enforcement points.** Each runs only when `MODULE_ENTITLEMENTS=enforce`; in `observe` mode they log "would deny" instead.
  - API: `lib/entitlementGate.ts`. A non-entitled module's API answers as signed out.
  - Pages and navigation tiles: `lib/moduleConfigStore.ts`.
  - Background jobs: `forEachJobOrganization` in `lib/tenant/jobs.ts`.

  Entitlements are cached for 30 s per process. In enforce mode, an entitlement read that fails refuses access (fail closed).

## Customization management

- **Requests** (`customization_requests`) go through `REQUESTED → UNDER_REVIEW → ESTIMATION → PROPOSAL_SENT → APPROVED → IN_DEVELOPMENT → TESTING → CLIENT_APPROVAL → DEPLOYED → COMPLETED`, or end as `REJECTED` / `CANCELLED`. Allowed transitions are in `lib/platform/customizationRules.ts`.
- **Timeline** (`customization_events`): status changes, comments, attachments, proposals, decisions, pricing changes, invoices and releases. Each event is `internal` or `client`, and the organization sees only `client` events.
- **Pricing:**
  - a one-time development fee, with discount and GST;
  - optional milestones (`customization_milestones`), each invoiced separately;
  - an optional recurring fee and maintenance fee.
- **The module behind a request** (`POST …/customizations/[id]/module`):
  - `register` creates a draft `org_specific` module owned by the requesting organization;
  - `link` attaches an existing module;
  - `publish` records a release (`platform_module_releases`) and grants the module to the organization (source `custom`).
- **No customer code runs.** A custom module is a Module Master row pointing at code NANTA ships in the application. Attachments are stored as files and served as downloads, never executed.

## Billing

- **Invoices** (`platform_invoices`, kind `subscription | addon | customization | infrastructure | maintenance | other`). Each invoice has lines (`platform_invoice_lines`), and every line has a `recurring` flag. A database constraint stops `customization` and `milestone` lines from being recurring, and the subscription generator has no input through which a one-time fee could enter.
- **Module Master add-ons.** A Module Master module with a list price is offered on every organization's plan control as the add-on `module:<key>`, at that price per month, and the agreed price is stored on the organization like any other add-on. This applies to a live module that isn't a built-in feature (those are priced in Add-ons) and isn't built for one organization (that is billed through its customization). It becomes an `Add-on:` line with GST, but only while the organization can use the module: an archived, restricted or dependency-blocked module is left out and shown in the preview. A priced grant for a module already billed as an add-on is not charged again.
- **Priced module grants** follow the same rule: one is billed only while the organization can use the module, so not while it is restricted, archived, built for another organization or missing a dependency. The preview lists it with the reason. Pure rules: `moduleAddOnItems` (`pricingShared.ts`), `subscriptionLines`, `notBilledModuleAddOns` and `notBilledGrants` (`invoiceRules.ts`).
- **Installation.** A new organization pays a one-time installation charge: one price on the MatrixIQ cloud, another instead of it with its own database and storage (on-premise), which has no storage charge. Both are set in Platform → Pricing and worked out by `priceModules` (`lib/platform/modulePricing.ts`). What was agreed is kept in `organizations.profile.installation`, and the next subscription invoice carries it as one line (`source_ref` `installation:<hosting>`), after every discount. Whether it has been charged is read from the invoices under the billing lock, so it is charged once, and voiding that invoice makes it due again (`lib/platform/installationCharge.ts`). Organizations from before this charge owe nothing unless they move to their own database and storage. The annual maintenance charge (AMC) for on-premise is stated on prices and quotations but never invoiced automatically.
- **GST.** Settings live in `lib/platform/gst.ts`. Intra-state invoices split into CGST + SGST, inter-state ones use IGST.
- **Payments** (`platform_payments`) are offline: bank, UPI, cheque, cash. One person records a payment with optional proof, and a second person verifies it, which issues the receipt number. Rejected payments keep their reason internally.
- **Infrastructure billing** (`organization_infrastructure_billing`) has four modes: included, monthly add-on, usage, or billed separately. A usage invoice with no usage reading is refused, never drafted short.
- **Revenue** (`lib/platform/revenueRules.ts`) reports invoiced (ex-GST), collected (verified payments, ex-GST), outstanding with aging, and totals per organization.
- **A missed payment never removes modules or data.** Generation only makes drafts, and nothing acts on overdue invoices automatically.

## Dedicated databases

- **Configuration** (`organization_database_configs`):
  - mode `shared | dedicated`;
  - provider `nanta_managed | customer_managed | aws_rds | on_prem`;
  - host, port, database name, user;
  - a **secret reference** in place of the password;
  - TLS mode, an optional CA reference, pool size and statement timeout;
  - status `draft → validated → ready → active` (or `disabled`, `error`).
- **Secrets** (`lib/infrastructure/secrets.ts`, `secretBox.js`). The password is never stored in an ordinary column. The reference is one of:
  - `env:NAME`: an environment variable on the server;
  - `vault:<id>`: AES-256-GCM ciphertext in `infrastructure_secrets`, sealed with a key from `INFRA_VAULT_KEYS` (a keyring, rotated with `npm run vault:rekey`);
  - `local:<id>`: development and test only.

  `aws-sm:` is reserved and refused, because Secrets Manager is not built.
- **Routing** (`lib/infrastructure/databaseRouter.ts`). An organization uses its own database only when its configuration is `active`. The router fails closed in three cases:
  - the routing snapshot has not loaded;
  - the database's schema version is behind this build (`lib/infrastructure/schemaVersion.ts`);
  - its circuit breaker is open.

  Nothing ever falls back from a dedicated database to the shared one. Pools come from `poolRegistry.ts`, capped overall by `DEDICATED_DB_CONNECTION_BUDGET`.
- **Connection tests** (`connectionTest.ts`) run through the SSRF guard (`targetGuard.ts`): the address is resolved once, checked, then pinned for the connection. Each test records latency, TLS, server version and schema version in `infrastructure_health_checks`. No error message ever contains the password.
- **Migration to a dedicated database** (`lib/infrastructure/migration/`):
  1. Lock the organization's writes.
  2. Validate the target.
  3. Copy in foreign-key order.
  4. Verify row counts and checksums for every table.
  5. Cut over in one control-plane transaction.

  Rollback copies any changes back, verifies, and unlocks. A failed copy removes what it wrote, and the shared database is never changed before cut-over. The retained shared rows are never deleted: after the rollback window they stay read-only. Each organization's database gets this build's schema with `npm run db:migrate:org -- <id>`.

## Storage routing

- **Location** (`organization_storage_configs`) has three modes:
  - `shared`: as before;
  - `nanta_dedicated`: a NANTA-owned bucket;
  - `customer_s3`: the customer's bucket, with an expected bucket owner account and an optional SSE-KMS key ARN.

  It moves through status `draft → verified → active`, and `disabled` makes it read-only.
- **Setup** (`storageSetup.ts`, `storageTest.ts`). The Platform generates the bucket policy for NANTA's principal (`AWS_S3_PRINCIPAL_ARN`). For a customer bucket, verification first reads an ownership file the customer placed (`<prefix>.matrixiq-ownership`) and compares it with this organization's token, which stops one customer's bucket being pointed at another organization. It then writes a health-check object with the configured encryption, checks that S3 applied it, reads it back and deletes it. Every request carries `ExpectedBucketOwner`.
- **Keys** are prefixed `orgs/<orgId>/`, and reads check that a key belongs to the requesting organization. New files go to the active location. Existing files stay where they are and are still read from there.

<a id="aws-scope"></a>
## AWS scope

By product decision, AWS is used for **S3 file storage only**, with one NANTA IAM principal for every bucket (plus SES, as before). This is what the decision rules out, and what covers each item instead:

| In the brief | What exists instead |
|---|---|
| STS AssumeRole with ExternalId | Customer buckets grant NANTA's principal through a bucket policy, and `ExpectedBucketOwner` stops a request from reaching the wrong account. |
| Secrets Manager | The app vault (AES-256-GCM, keyring in `INFRA_VAULT_KEYS`) or `env:` references |
| KMS envelope encryption | The SSE-KMS key ARN on a customer bucket. Vault keys are environment variables. |
| RDS / Aurora | Supported as an ordinary PostgreSQL host with TLS. There is no IAM database authentication. |
| On-prem connector | Not built. An on-prem database is reachable only if the customer exposes it over TLS or a VPN, and private addresses need the explicit "private network" setting. |

## Organization infrastructure dashboard

`/settings/infrastructure` is for the organization's Super Admin only. It shows where the organization's data and files live, masked (no host names or secrets), with health and usage. The Super Admin can:

- request a dedicated database or storage, or a password change (`infrastructure_change_requests`);
- submit a password, which goes straight into the vault and is never shown again;
- test a connection, rate-limited.

A Platform owner approves or rejects each request. Approving needs step-up.

## Platform security services

| Service | File |
|---|---|
| Platform session (HMAC, optional or required TOTP), login lockout | `lib/platform/session.ts`, `viewer.ts` |
| Rate limits and lockouts, shared by every instance | `lib/platform/rateLimits.ts` (`platform_rate_limit_hits`) |
| Audit checkpoints | `lib/platform/auditCheckpoint.ts` |
| Role permissions (`owner`, `admin`, `support`, `billing`) | `PLATFORM_PERMISSIONS` in `lib/platform/viewer.ts`, `platformRoute` in `routeAuth.ts` |
| Step-up (fresh TOTP, 10 min) | `lib/platform/stepUp.ts`, `app/api/platform/auth/step-up` |
| Session revocation | `platform_users.sessions_revoked_at`; organization users' `sessionEpoch` |
| Hash-chained, append-only audit log | `lib/platform/auditChain.ts`, `logPlatformAction` in `store.ts` |
| SSRF guard | `lib/infrastructure/targetGuard.ts` |
| CSP | `lib/security/contentSecurityPolicy.js` |
| Shared database TLS | `db/config/ssl.js` |

The details are in [security.md](security.md).

<a id="services"></a>
## Services added (`lib/`)

| Area | Files |
|---|---|
| Entitlements | `entitlements.ts`, `entitlementRules.ts`, `entitlementGate.ts`, `moduleCatalog.ts`, `platform/entitlementStore.ts`, `platform/entitlementCache.ts` |
| Customizations | `platform/customizationRules.ts`, `platform/customizationStore.ts`, `customizationClient.ts` |
| Billing | `platform/invoiceRules.ts`, `platform/gst.ts`, `platform/infraBilling*.ts`, `platform/revenue*.ts`, `platform/clientBilling.ts`, `orgBillingAccess.ts` |
| Database infrastructure | `infrastructure/databaseRouter.ts`, `dedicatedBundle.ts`, `poolRegistry.ts`, `routedProxies.ts`, `controlPlane.ts`, `crossDatabase.ts`, `databaseConfig{Rules,Shared,Store}.ts`, `secrets.ts`, `secretBox.js`, `connectionTest.ts`, `targetGuard.ts`, `schemaVersion.ts`, `requestOrgHeader.ts`, `tenant/orgHeader.ts` |
| Migration engine | `infrastructure/migration/{catalog,conn,copier,migrationStore,plan,runner}.ts`, `infrastructure/writeLocks.ts` |
| Storage | `infrastructure/storageRouter.ts`, `storageConfig{Rules,Shared,Store}.ts`, `storageSetup.ts`, `storageTest.ts`, `s3Clients.ts` |
| Organization dashboard | `orgInfrastructureClient.ts`, `infrastructure/orgInfrastructure{Load,Shared,View}.ts`, `infrastructure/changeRequest{Rules,Shared,Store}.ts`, `infrastructure/actionRateLimit.ts` |
| Platform security | `platform/auditChain.ts`, `platform/auditCheckpoint.ts`, `platform/rateLimits.ts`, `platform/stepUp.ts`, `platform/stepUpClient.ts`, `platform/routeAuth.ts`, `security/contentSecurityPolicy.js`, `security/cspReport.ts` |
| Scripts | `scripts/migrate-org-database.js` (`npm run db:migrate:org`), `scripts/vault-rekey.js` (`npm run vault:rekey`) |

## Screens added

**Platform** (`/platform`, sidebar labels in brackets):

- Module Master (`/platform/modules`: list, new, edit with releases)
- Pricing (`/platform/plans`: module, Administration, user and storage prices, yearly discount and GST; `/platform/plans/requests`: subscription requests)
- Customizations (list, new, detail with timeline, pricing, milestones, module and invoices)
- Billing & invoices (`/platform/billing`: invoice, payment and receipt pages, GST settings)
- Revenue
- Infrastructure requests
- Audit log, with the integrity check for owners
- Organization page tabs:
  - **Overview** (infrastructure billing and the monthly bill)
  - **Modules** (entitlements and overrides)
  - **Infrastructure** (database, connection test, migration, storage, requests)

**Organization**, Administration section:

- Customization Requests (`/admin/customizations`): roles marked privileged in Role Management (Super Admin, Admin and Manager by default)
- Infrastructure (`/settings/infrastructure`): Super Admin only
- Billing (`/settings/billing`, with invoice and receipt pages): Super Admin only
