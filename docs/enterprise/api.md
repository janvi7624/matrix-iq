# API reference — enterprise endpoints

Every endpoint added or changed by the enterprise work. Paths are written as their `app/api` folders, so `[id]` is a path parameter. All bodies are JSON unless marked *multipart*. `tests/unit/enterpriseDocs.test.ts` checks every row below against the route files: the path must exist and export the method, and every route in these areas must be listed.

## Conventions

- **Errors** are `{ "error": "<message for a person>" }` with an HTTP status:
  - `400`: invalid input. The message says what to fix.
  - `401`: not signed in.
  - `403`: not allowed.
  - `404`: not found, which includes another organization's record.
  - `409`: conflict (stale `version`, wrong state, or one already open).
  - `413`: upload too large.
  - `423`: the organization is locked for a data move.
  - `429`: rate-limited.
- **Organization comes from the session**, never from the body or query. On organization endpoints, another organization's id reads as `404`.
- **Credentials are write-only.** No response contains a password, secret reference value, database URL or vault key. Platform responses show host names to `viewInfrastructure` roles. Organization responses mask hosts, buckets and account numbers.
- **Audit.** Every change on a Platform endpoint writes a row to the hash-chained Platform audit log. Organization actions on customizations and infrastructure write one too, attributed to the organization user.

### Platform permissions

Platform endpoints need a Platform session (`mx_platform_session`). Organization sessions are refused: they are signed with a different key domain. Permissions (`PLATFORM_PERMISSIONS`, `lib/platform/viewer.ts`):

| Permission | Roles |
|---|---|
| `viewOrganizations` | owner, admin, support, billing |
| `manageOrganizations`, `managePlans`, `manageModules`, `manageCustomizations` | owner, admin |
| `manageBilling` | owner, admin, billing |
| `viewInfrastructure` | owner, admin |
| `manageInfrastructure`, `manageTeam` | owner |

### Step-up

Endpoints marked **step-up** also need a two-factor confirmation from the last 10 minutes (cookie `mx_platform_stepup`, bound to the person and their session). Without one they answer:

```json
403 { "error": "…", "stepUp": "required" }   // has two-factor: ask for a code
403 { "error": "…", "stepUp": "enroll" }     // no two-factor yet: set it up first
```

The Platform UI catches this, shows the code dialog, calls `POST /api/platform/auth/step-up`, and retries.

## Platform: authentication and audit

| Method | Path | Permission | Body / input | Result |
|---|---|---|---|---|
| POST | `/api/platform/auth/step-up` | Any full Platform session | `{ "code": "123456" }` confirms. Each code works once: a code already used to sign in or confirm is refused (`401`). `{ "action": "setup", "password": "…" }` starts two-factor enrolment (only while two-factor is off). | Confirm: sets the step-up cookie, `200 { ok: true }`; a wrong code is `401`. Setup: `{ secret, uri }` for the authenticator app, and the first correct code then enables two-factor. Failures count toward the login lockout (`429`). |
| POST | `/api/platform/auth/logout` | — | — | Clears the session **and** step-up cookies |
| POST | `/api/platform/audit/verify` | `manageTeam` | Optional `{ checkpoint: "<seq>:<hash>" }` saved earlier outside the database (`400` if malformed) | `{ ok, checked, unchained, head, firstBreak?, checkpointChecked, checkpoint }`. With a checkpoint, the check also fails if that entry is gone or different (entries cut off the end). `checkpoint` is the current head, to save. The check is audited. |

## Platform: team

| Method | Path | Permission | Body / input | Result |
|---|---|---|---|---|
| GET | `/api/platform/team` | Any Platform role | — | `{ team }`: members, with no password hashes or two-factor secrets |
| POST | `/api/platform/team` | `manageTeam`, **step-up** | `{ email, name, role }` | `201 { id, password }`: a generated password, shown this once |
| PATCH | `/api/platform/team/[id]` | `manageTeam`, **step-up** | `{ role }`, `{ status: "active" \| "inactive" }`, `{ action: "reset-password" }` or `{ action: "reset-2fa" }` | Each change **ends that person's sessions**. The last active owner can't be removed. |

## Platform: modules and plans

| Method | Path | Permission | Body / input | Result |
|---|---|---|---|---|
| GET | `/api/platform/modules` | Any Platform role | — | Module Master |
| POST | `/api/platform/modules` | `manageModules` | Module fields (`parseModuleInput`, `lib/moduleCatalog.ts`) | `201`. `org_specific` needs an owner organization. |
| PUT | `/api/platform/modules/[key]` | `manageModules` | Module fields | Updated module |
| GET | `/api/platform/modules/[key]/releases` | `viewOrganizations` | — | Releases, newest first |
| POST | `/api/platform/modules/[key]/releases` | `manageModules` | `{ version, notes }` | `201`. The version is unique per module. |
| GET | `/api/platform/module-pricing` | Any Platform role | — | Every sidebar module with its price and status, and the user, storage, Administration, installation, AMC, yearly-discount and GST settings |
| PUT | `/api/platform/module-pricing` | `managePlans` | `{ modules: [{ key, price, status }] }` and/or `{ settings, yearlyDiscountPct, gstRate }` | The catalog as it is now. Audited. |
| PUT | `/api/platform/organizations/[id]/subscription` | `manageOrganizations` | `{ requestId }` or `{ selection, discount }`; `selection` is `{ modules, users, storageGb, cycle, hosting }`, with `hosting` `cloud` or `onprem` (the customer’s own database and storage) | Turns on a module-based subscription; priced on the server. Audited. |
| POST | `/api/settings/billing/subscription` | Organization's top admin | `{ selection, message }` | `201`. A request for the Platform; nothing changes until it is activated. |
| GET | `/api/platform/plans` | Any Platform role | — | Plans, including archived ones |
| POST | `/api/platform/plans` | `managePlans` | Plan fields (`parsePlanInput`, `lib/platform/planStore.ts`) | `201` |
| PUT | `/api/platform/plans/[id]` | `managePlans` | Plan fields | Updated plan |
| POST | `/api/platform/plans/[id]/duplicate` | `managePlans` | `{ id, name }` for the copy | `201` |
| POST | `/api/platform/plans/[id]/archive` | `managePlans` | `{ archived: true \| false }` | An archived plan stays on the organizations that have it, but can't be newly chosen. |
| POST | `/api/platform/plans/apply-cost-prices` | `managePlans` | — | Existing endpoint, unchanged: sets every plan's prices to the highest cost plus margin. Audited. |

## Platform: organization entitlements

| Method | Path | Permission | Body / input | Result |
|---|---|---|---|---|
| GET | `/api/platform/organizations/[id]/entitlements` | `viewOrganizations` | — | The resolved modules, each with the source that grants or refuses it, plus every override |
| POST | `/api/platform/organizations/[id]/entitlements` | `manageOrganizations` | Override (`parseOverrideInput`, `lib/entitlementRules.ts`): module, source (`assigned`, `promo`, `custom` or `restriction`), optional start, expiry, price and reason | `201`. `409` for a deleted organization (read-only). |
| DELETE | `/api/platform/organizations/[id]/entitlements/[entitlementId]` | `manageOrganizations` | — | Revokes the override, which is kept as history |

## Platform: customizations

| Method | Path | Permission | Body / input | Result |
|---|---|---|---|---|
| GET | `/api/platform/customizations` | `viewOrganizations` | Query filters | Requests |
| POST | `/api/platform/customizations` | `manageCustomizations` | `{ organizationId, requestedBy, title, category, scope, spec, priority }` (`parseRequestDetails`) | `201` |
| GET | `/api/platform/customizations/[id]` | `viewOrganizations` | — | Request, full timeline, milestones, invoices |
| PATCH | `/api/platform/customizations/[id]` | `manageCustomizations` | `{ section: "details" \| "planning" \| "pricing", … }` or `{ milestones: [...] }` (`lib/platform/customizationRules.ts`) | Updated request |
| POST | `/api/platform/customizations/[id]/status` | `manageCustomizations` | `{ to, note }` | Only allowed transitions. `400` otherwise. |
| POST | `/api/platform/customizations/[id]/comments` | `manageCustomizations` | *multipart*: text, `internal` or `client` visibility, optional file | `201`. `413` if the file is too large. |
| GET | `/api/platform/customizations/[id]/attachments/[eventId]` | `viewOrganizations` | — | The file, as a download |
| POST | `/api/platform/customizations/[id]/module` | `manageModules` | `{ action: "register", key }`, `{ action: "link", key }` or `{ action: "publish", version?, notes? }` | `register`: draft `org_specific` module. `publish`: release recorded and module granted to the organization. |
| POST | `/api/platform/customizations/[id]/invoice` | `manageBilling` | `{ milestoneId?, dueDate? }` | `201`: a one-time `customization` invoice (whole fee or one milestone). Never recurring. |

## Platform: notifications

`lib/platform/notifications.ts`. Raised by subscription requests, an organization's customization requests, messages and decisions, and services that end. Every address on the email list gets each one by email; the list gives no access to the Platform.

| Method | Path | Permission | Body / input | Result |
|---|---|---|---|---|
| GET | `/api/platform/notifications` | `viewOrganizations` | `?before=<last id shown>`, `?limit=` (50 at most) | `{ items, next, unread }`, newest first. Read marks are the signed-in person's own. |
| PATCH | `/api/platform/notifications` | `viewOrganizations` | `{ id }`, or `{ upTo }` for that one and everything older | `{ unread }` |
| POST | `/api/platform/notifications/emails` | `manageNotificationEmails` | `{ email, name? }` | `201 { email }`. `400` if it is already on the list or the list is full (50). |
| DELETE | `/api/platform/notifications/emails/[id]` | `manageNotificationEmails` | — | The address gets no more emails |
| POST | `/api/platform/notifications/emails/[id]/test` | `manageNotificationEmails` | — | Sends a sample. `400` when this server sends no email. |

## Platform: billing

| Method | Path | Permission | Body / input | Result |
|---|---|---|---|---|
| GET | `/api/platform/invoices` | `viewOrganizations` | Query filters | Invoices |
| POST | `/api/platform/invoices` | `manageBilling` | Manual invoice (`parseManualInvoiceInput`, `lib/platform/invoiceRules.ts`) | `201` draft |
| GET | `/api/platform/invoices/[id]` | `viewOrganizations` | — | Invoice with lines, payments and GST split |
| PATCH | `/api/platform/invoices/[id]` | `manageBilling` | `{ status: "draft" \| "issued" \| "partially_paid" \| "paid" \| "void", paymentRef? }` | Allowed transitions only |
| POST | `/api/platform/invoices/generate` | `manageBilling` | `{ month: "yyyy-mm", organizationId? }` | `201`. Drafts subscription invoices (and separate infrastructure invoices). A second run creates nothing. Usage billing without a reading is reported, not drafted. |
| POST | `/api/platform/invoices/[id]/payments` | `manageBilling` | *multipart*: payment fields (`parsePaymentInput`) and optional proof file | `201` pending payment |
| PATCH | `/api/platform/payments/[id]` | `manageBilling` | `{ action: "verify" }` or `{ action: "reject", reason }` | Verify issues the receipt number and moves the invoice to partly paid or paid. Verification is meant for a second person, though an owner may verify their own. |
| GET | `/api/platform/payments/[id]/proof` | `manageBilling` | — | The proof file, as a download |
| GET | `/api/platform/gst` | `manageBilling` | — | Seller GST settings |
| PUT | `/api/platform/gst` | `manageBilling` | `parseGstSettings` (`lib/platform/gst.ts`) | Saved settings |
| GET | `/api/platform/organizations/[id]/infrastructure-billing` | `manageBilling` | — | The setting, plus a preview of next month's invoices split into components. `preview.subscription.notBilled` lists Module Master add-ons (`module:<key>`) and priced module grants (`grant:<key>`) left out this month because the organization can't use the module, each with `{ key, name, reason }`. |
| PUT | `/api/platform/organizations/[id]/infrastructure-billing` | `manageBilling` | `parseInfraBillingInput` fields + `version` | `409` on a stale version |

## Platform: organization infrastructure

| Method | Path | Permission | Body / input | Result |
|---|---|---|---|---|
| GET | `/api/platform/organizations/[id]/infrastructure/database` | `viewInfrastructure` | — | Configuration (secret shown only as its kind), latest health check, routing state |
| PUT | `/api/platform/organizations/[id]/infrastructure/database` | `manageInfrastructure`, **step-up** | The screen sends `{ mode: 'shared' }` (NANTA database) or `{ mode: 'dedicated', databaseUrl }` (own database). The server splits the URL into host, port, database, user and sslmode, puts the password in the vault, and never stores, logs or returns the URL (`parseDatabaseUrl`). The full field form `{ mode, provider, host, port, databaseName, username, secret, tlsMode, caCertRef, allowPrivateNetwork, poolMax, statementTimeoutMs }` is still accepted (`parseDatabaseConfigInput`). | Saved as a draft. `409` on a stale version or while a migration is open. |
| POST | `/api/platform/organizations/[id]/infrastructure/database/test` | `manageInfrastructure` | — | Connection test through the SSRF guard: `{ ok, latencyMs, tls, serverVersion, schemaVersion, message }`. The message never contains the password. |
| GET | `/api/platform/migrations` | `viewInfrastructure` | — | Every database this build uses (NANTA's shared one and each organization's own) with how many migrations it is missing, and the current or last "Run pending migrations" run with live progress. |
| POST | `/api/platform/migrations` | `manageInfrastructure`, **step-up** | — | Runs the pending migrations everywhere, one database after another: the shared one (`sequelize-cli db:migrate`), then each organization's own (as "Set up tables", then a connection test). Up-to-date databases are skipped. `202`; `409` while a run is going. |
| GET | `/api/platform/organizations/[id]/infrastructure/database/prepare` | `viewInfrastructure` | — | The "Set up tables" run for this organization: `{ running, ok, message, startedAt, finishedAt }` (this server process only). |
| POST | `/api/platform/organizations/[id]/infrastructure/database/prepare` | `manageInfrastructure`, **step-up** | — | Runs this build's migrations on the organization's own database (`scripts/migrate-org-database.js` in a child process; the URL exists only in its environment), then tests the connection. `202`; `409` with no saved own database, while a data move is copying or checking (allowed once cut over with nothing running), or while a run is going. |
| POST | `/api/platform/organizations/[id]/infrastructure/database/connection` | `manageInfrastructure`, **step-up** | `{ databaseUrl }` | "Edit database URL" for an organization already served from its own database: the SAME database at a new address or with a new password (`lib/infrastructure/connectionChange.ts`). The new URL is tested (it must connect with a current schema) and this organization's users are compared with the current connection (count and an id fingerprint) before the configuration switches; the old pool is dropped and the old secret revoked. The URL is never stored, logged or returned. `400` when the new database holds different data; `409` while a data move is copying or checking. |
| POST | `/api/platform/organizations/[id]/infrastructure/database/disable` | `manageInfrastructure`, **step-up** | `{ disabled: true \| false }` | Disables or re-enables a configuration that is not serving the organization. Nothing is deleted. An active database leaves service only through a rollback. `409` while a migration is open. |
| GET | `/api/platform/organizations/[id]/infrastructure/migration` | `viewInfrastructure` | — | Recent migrations, the newest one's log, and the write lock |
| POST | `/api/platform/organizations/[id]/infrastructure/migration` | `manageInfrastructure`, **step-up** | — | `202`: the copy starts in the background, and the page polls `GET`. `409` if one is open. |
| POST | `/api/platform/organizations/[id]/infrastructure/migration/[migrationId]` | `manageInfrastructure`, **step-up** | `{ action: "cutover" \| "rollback" \| "abort" }` | `202` for long steps; `409` in the wrong state. |
| GET | `/api/platform/organizations/[id]/infrastructure/move` | `viewInfrastructure` | — | "Move all data" status: the database and storage configuration, the newest database move and file move (with progress), and for each direction what would move and why not (`movePlan`). |
| POST | `/api/platform/organizations/[id]/infrastructure/move` | `manageInfrastructure`, **step-up** | `{ direction: "to_own" \| "to_nanta" }` | Starts whatever is set up, in the background. `to_own`: the database copy with automatic cut-over once verified, and a file copy from NANTA's bucket to the organization's. `to_nanta`: the database rollback, and a file copy back. Nothing is deleted. `202` with `{ started, errors, notMoved }`; `409` when nothing can move (with the reasons). |
| GET | `/api/platform/organizations/[id]/infrastructure/storage` | `viewInfrastructure` | — | Storage location, its status, and the bucket policy to give the customer |
| PUT | `/api/platform/organizations/[id]/infrastructure/storage` | `manageInfrastructure`, **step-up** | `{ mode: "shared" \| "nanta_dedicated" \| "customer_s3", bucket, region, prefix, kmsKeyArn, expectedBucketOwner, version }` (`parseStorageConfigInput`) | Saved as a draft |
| POST | `/api/platform/organizations/[id]/infrastructure/storage/test` | `manageInfrastructure` | — | Ownership file, encrypted write, read-back, delete: `{ ok, steps, message }` |
| POST | `/api/platform/organizations/[id]/infrastructure/storage/activate` | `manageInfrastructure`, **step-up** | — | Needs a passing test of the current configuration from the last 24 hours. `409` for a deleted organization. |
| POST | `/api/platform/organizations/[id]/infrastructure/storage/disable` | `manageInfrastructure`, **step-up** | — | The location becomes read-only |
| PUT | `/api/platform/organizations/[id]/infrastructure/ai-key` | `manageInfrastructure`, **step-up** | `{ provider: "openai" \| "anthropic", key }` | The organization's own AI key for its staff chatbot (`lib/chat/orgAiKeys.ts`). Checked with the provider, sealed in the vault, never returned. From then on its chatbot uses only its own keys, never NANTA's. `409` for NANTA and deleted organizations. Audited. |
| DELETE | `/api/platform/organizations/[id]/infrastructure/ai-key` | `manageInfrastructure`, **step-up** | `{ provider }` | Erases that key. With none left, the chatbot uses NANTA's key (the default). Audited. |
| GET | `/api/platform/organizations/[id]/infrastructure/requests` | `viewInfrastructure` | — | The organization's change requests |
| POST | `/api/platform/organizations/[id]/infrastructure/requests/[requestId]` | `manageInfrastructure` (**step-up** to approve) | `{ action: "approve" \| "reject" \| "test", note? }` | Approve applies the change **as a draft**: nothing goes live without test → migrate → cut over. |

## Organization: customizations

For organization users in a privileged role (`isPrivileged` in Role Management: Super Admin, Admin and Manager by default). The organization comes from the session.

| Method | Path | Permission | Body / input | Result |
|---|---|---|---|---|
| GET | `/api/admin/customizations` | Privileged role | — | This organization's requests |
| POST | `/api/admin/customizations` | Privileged role | `{ title, category, scope, priority }` | `201` |
| GET | `/api/admin/customizations/[id]` | Privileged role | — | Request with **client-visible** events only |
| POST | `/api/admin/customizations/[id]/comments` | Privileged role | *multipart*: text, optional file | `201` |
| GET | `/api/admin/customizations/[id]/attachments/[eventId]` | Privileged role | — | The file, if its event is client-visible |
| POST | `/api/admin/customizations/[id]/decision` | Privileged role | `{ decision: "approve" \| "reject", comment? }` | Accepts or declines a proposal or delivery |

## Organization: infrastructure

Super Admin only (`lib/orgInfrastructureClient.ts`).

| Method | Path | Permission | Body / input | Result |
|---|---|---|---|---|
| GET | `/api/settings/infrastructure` | Super Admin | — | Masked view: database and storage location, health, usage, requests. No secret, reference, full host, bucket or account number. |
| POST | `/api/settings/infrastructure/requests` | Super Admin | `{ kind: "database" \| "database_password" \| "storage" \| "other", details, message, password? }` (`parseChangeRequest`) | `201`. The password goes straight into the vault and is never returned. `409` if a request of that kind is already open. Rate-limited (`429`). |
| POST | `/api/settings/infrastructure/requests/[id]` | Super Admin | `{ action: "test" \| "cancel" }` | `test` checks a requested database through the SSRF guard. Rate-limited. |
| POST | `/api/settings/infrastructure/verify` | Super Admin | `{ target: "database" \| "storage" }` | Tests the configured database or storage and records the result. It never activates anything. Rate-limited. |

## Public

| Method | Path | Permission | Body / input | Result |
|---|---|---|---|---|
| POST | `/api/public/csp-report` | None | A browser CSP violation report (`report-uri` or Reporting API format), up to 16 KB | `204`. Logged as `[csp]` with origin and path only, at most 60 lines a minute. |

## Existing endpoints changed

These kept their contracts. Only how they find the organization or module changed.

- **Cron routes** (`/api/cron/daily-report-sweep`, `daily-report-monthly-summary`, `backoffice-monthly-summary`, `festival-campaigns`): still `CRON_SECRET`. Each now runs once per organization (`forEachJobOrganization`), in that organization's database, and skips organizations without the module when entitlements are enforced.
- **`/api/cron/chat-cleanup`** (new): `CHAT_CLEANUP_CRON_SECRET`, else `DAILY_REPORT_CRON_SECRET`. Runs for every organization, suspended and cancelled ones too. Deletes chats past their expiry date, settles cost reservations open for more than 5 minutes, deletes settled ones older than 7 days.
- **`/api/integrations/meta/webhook`**: resolves the organization that owns the Meta page and runs every database call as that organization. Events for an unknown page are refused, and logged by id only.
- **`/api/announcements`**: also returns a "Maintenance in progress" notice while the organization's data is being moved.
- **Every authenticated API** passes through the entitlement gate. With `MODULE_ENTITLEMENTS=enforce`, a module the organization isn't entitled to answers `401`, as if signed out.
- **Writes during a data move** answer `423` on routes that use `apiErrorResponse`.
