# Security

This page lists the controls the enterprise work relies on, grouped by threat, with where each is enforced and how it is tested. The known gaps are listed honestly at the end. Brief §11 and §16 map onto the sections below. The tests are listed in [testing.md](testing.md).

## Tenant isolation

| Threat | Control | Where |
|---|---|---|
| One organization reads or changes another's rows | Every tenant query on the shared database is filtered by the running organization. `TENANT_SCOPING=enforce` fails any tenant query that has no organization. | `lib/tenant/context.ts` hooks; raw SQL is checked by the `rawSqlOrgScope` test, which scans every file |
| A forged organization id from the client | The organization comes from the verified session. `proxy.ts` strips client-sent org headers and sets an HMAC-signed one. Routes use `requestOrgId()`, and a body's `organization_id` is ignored. | `proxy.ts`, `lib/tenant/orgHeader.ts`, `lib/tenant/requestOrg.ts` |
| A request reaches another organization's dedicated database | The router picks the database only from the verified organization. A user is looked up in their own organization's database. | `lib/infrastructure/databaseRouter.ts` |
| Data written to the wrong database while routing is uncertain | Fail closed: before the routing snapshot loads, when the schema is behind, or when the circuit breaker is open, the request fails. There is never a fallback from a dedicated database to the shared one. | `databaseRouter.ts`, `schemaVersion.ts` |
| Writes lost during a data move | The organization's writes are locked while it moves (423). After cut-over the shared copy is read-only (`source_retained`), and it stays locked after the copy is removed. | `lib/infrastructure/writeLocks.ts` |
| Customer data deleted by mistake | After a move to a dedicated database, the organization's shared rows are never deleted: they stay read-only. A rollback verifies every table before switching back. | `runner.ts` |
| Background jobs run for the wrong organization | Each job runs once per organization inside `runAsOrg`, so it uses that organization's database and modules | `lib/tenant/jobs.ts` |
| One organization's files reach another | Keys are prefixed `orgs/<orgId>/`, and a read checks that the key belongs to the requester. Customer buckets need `ExpectedBucketOwner` and an ownership token. | `lib/fileStorage.ts`, `storageRouter.ts`, `storageTest.ts` |
| A custom module leaks to other organizations | An `org_specific` module is refused to every organization except its owner, even if someone grants it by mistake | `lib/entitlementRules.ts` |

## Authorization

- **Organization users can't reach the Platform.** Platform and organization sessions are signed with different key domains, so an organization token copied into the Platform cookie is refused. `proxy.ts` sends `/platform` pages to the Platform login and answers Platform APIs with 401.
- **Platform roles** (`owner`, `admin`, `support`, `billing`) gate every Platform endpoint through `platformRoute` / `platformCan`. Only owners change infrastructure or the team.
- **Organization-side endpoints:** infrastructure and billing are Super Admin only. Customization requests need a privileged role.
- **Modules:** with `MODULE_ENTITLEMENTS=enforce`, APIs, pages, navigation tiles and jobs of modules an organization doesn't have are refused. So is everything, if entitlements can't be read (fail closed).

## Credentials and secrets

- **No secret in an ordinary column.** Database passwords are references (`env:`, `vault:`, `local:` in development). Vault entries are AES-256-GCM, bound to their row id, organization and purpose, with the keys in `INFRA_VAULT_KEYS`, outside the database.
- **Write-only.** A password submitted in the app goes straight into the vault and is never returned, shown or logged. Responses show only what kind of reference it is.
- **No database URLs in the browser or the logs.** `scripts/migrate-org-database.js` builds the dedicated database's URL only in a child process's environment, and never prints it.
- **Error redaction.** Connection errors pass through `safeMessage` (`connectionTest.ts`), which blanks the actual password, any `postgres://` URL, and `password=`/`secret=`/`token=` pairs. `infrastructure_health_checks.message` stores only the redacted text.
- **Tests never reach a real database.** `tests/setup/noLiveDatabase.ts` points `DATABASE_URL` at a closed port during every unit test.

## Network: SSRF

Customer-supplied hosts (database hosts) are resolved, checked and **pinned** before a connection opens (`lib/infrastructure/targetGuard.ts`):

- **Refused:** loopback, link-local, the cloud metadata addresses (IPv4 `169.254.169.254` and AWS's IPv6 `fd00:ec2::254`), multicast, the documentation ranges, and unspecified addresses.
- **Private only when the organization's configuration explicitly allows a private network:** RFC 1918 ranges, CGNAT and IPv6 ULA.
- **IPv6 is expanded before it is classified**, so `0:0:0:0:0:0:0:1`, `::ffff:7f00:1` and similar spellings can't pass. Addresses that carry an IPv4 address inside them (v4-mapped, SIIT, NAT64, 6to4) are judged by that IPv4 address. IPv4-compatible addresses, NAT64 local-use and Teredo are refused.
- The address is pinned for the connection itself, so a DNS answer that changes between the check and the connection (DNS rebinding) doesn't help.

`INFRA_ALLOW_LOCAL_TARGETS=1` relaxes this for development only.

## Transport

- **Shared database:** `DATABASE_SSL_MODE=verify-full` checks the certificate and the host name, with an optional CA (`DATABASE_SSL_CA`). `require` encrypts without checking the certificate, and production logs a warning. An unknown mode or an unreadable CA stops start-up.
- **Dedicated databases:** each configuration chooses its own TLS mode and CA, and the default is `verify-full`. The app and `npm run db:migrate:org` both use them; the shared database's TLS settings never apply to a dedicated database.
- **Browser:** the app's security headers (HSTS and others in `next.config.ts`), plus the Content-Security-Policy below.

## Platform administrators

- **Two-factor (TOTP)** for Platform sign-in. It is optional unless `PLATFORM_MFA=required`.
- **Step-up for sensitive actions** (infrastructure, the Platform team): a fresh code for someone with two-factor; for someone without it, their sign-in password again (10 minutes). With `PLATFORM_MFA=required`, everyone must set up two-factor first.
- **Each authenticator code works once.** The newest step used is recorded (`totp_last_step`) and claimed with one conditional UPDATE, so a code used to sign in or confirm, or any older one, is refused, even if two requests race. Changing the authenticator clears it.
- **Step-up:** these actions need a fresh code (10 minutes):
  - saving or disabling a database;
  - saving, activating or disabling storage;
  - starting or acting on a migration;
  - approving an infrastructure request;
  - adding or changing a team member.

  An owner without two-factor is walked through enrolling, with their password.
- **Session invalidation:**
  - A role, status, password or two-factor change by an owner ends that person's Platform sessions and step-ups (`sessions_revoked_at`).
  - For organization users, a role change or an admin password reset ends their sessions (`sessionEpoch`).
- **Lockout:** 5 failed sign-ins or step-up codes per email or IP in 15 minutes locks that email or IP for the rest of the window. It is counted in the database, so it survives restarts and holds across instances ([Rate limiting](#rate-limiting)).

## Audit

- Every Platform change, and every organization action on customizations and infrastructure, writes a `platform_audit_logs` row with actor, organization, action, details and IP.
- **Tamper-evident:** each row's SHA-256 hash covers its content and the previous row's hash, and it is written under an advisory lock so the chain can't fork. Database triggers refuse UPDATE, DELETE and TRUNCATE.
- **Platform → Audit log → Check integrity** (owners) reports the first missing, reordered, unlinked or edited row.
- **Cut-off tail.** The chain alone can't show the newest entries being removed. The check shows a checkpoint (`<seq>:<hash>` of the newest entry) to save outside the system, and accepts one saved earlier: if that entry is gone or different, the check fails. The server also writes the head to its own log daily (`[audit-head] …`), which is outside the database (`lib/platform/auditCheckpoint.ts`).

## Rate limiting

| What | Limit |
|---|---|
| Platform sign-in and step-up codes | 5 failures per email or IP per 15 minutes. A reused code counts as a failure. |
| An organization's connection tests and verifications | 5 per organization per 10 minutes |
| An organization's new infrastructure requests | 10 per organization per hour |
| The public demo-request form | 5 per IP per hour |
| The consent step before it (`/api/public/demo-request/consent`) | 10 per IP per hour |
| CSP reports | 60 logged per minute; bodies over 16 KB refused |
| Organization sign-in | 8 failures in a row per username in 15 minutes (`login_history`, in the organization's own database) |

All but the last two are counted in `lib/platform/rateLimits.ts`:

- **Shared and durable.** By default (`RATE_LIMIT_STORE=database`) counts live in `platform_rate_limit_hits` in the shared database. A restart doesn't clear them, and every app instance sees the same counts.
- **No race.** A slot is taken *before* the password or code is checked, under a per-key advisory lock and for every key at once, or for none. So parallel guesses can't all slip past a "not locked yet" check: at most 5 are ever in flight or counted.
- **Successes.** A failed guess stays counted. A right password resets the account's count. A right sign-in code, and any step-up answer that isn't a wrong password or code, gives the attempt back.
- **Fail closed.** If the count can't be read or written, the attempt is refused. So is an unknown `RATE_LIMIT_STORE`.
- **No personal data.** Only the SHA-256 of each key is stored (an email, IP or organization id never is), and a CHECK constraint enforces it.
- **The old behaviour:** `RATE_LIMIT_STORE=memory` keeps counts in the process, as before.

## Content-Security-Policy

- **Always enforced:** `object-src 'none'; base-uri 'self'; frame-ancestors 'none'`.
- **Full policy:**
  - `default-src 'self'`;
  - scripts and styles from `'self'` plus `'unsafe-inline'`;
  - images from `'self' data: blob: https:`;
  - `connect-src 'self'`;
  - `form-action 'self'`;
  - `upgrade-insecure-requests` in production.

  It is report-only by default; `CSP_MODE=enforce` enforces it. Reports go to `/api/public/csp-report`.
- **Script nonces** (`CSP_SCRIPT_NONCE=on`, opt-in): `proxy.ts` gives each page request a fresh 128-bit nonce, and scripts need it (`script-src 'self' 'nonce-…' 'strict-dynamic'`), so `'unsafe-inline'` is gone for scripts. Next puts the nonce on its own scripts. Every page then renders per request. Styles keep `'unsafe-inline'`: nonces don't cover `style="…"` attributes, and injected styles can't run code.

## Custom code

The brief forbids running customer-supplied code, and none runs. A custom module is a Module Master entry pointing at code NANTA ships in the application. Customization attachments are stored as files and only downloaded.

## Billing safety

A missed or rejected payment changes nothing automatically: no module is removed and no data is touched. Invoice generation only drafts.

The reverse holds too: an organization is never charged for a module it can't use. A Module Master add-on or a priced module grant is left off the monthly invoice while the module is restricted, archived, built for another organization or missing a dependency, and the preview says why. If entitlements can't be read, the invoice is refused rather than drafted with a guess.

## Known gaps

| Gap | Effect | Upgrade path |
|---|---|---|
| The vault key is on the app server | A database leak alone exposes no password, but a server compromise exposes both the key and the ciphertext | A managed secrets service (out of the current AWS scope) |
| The CSP-report limit is still per process | A restart or a second instance allows more `[csp]` log lines | Only logging is affected. Move it to `lib/platform/rateLimits.ts` if log volume matters. |
| A cut-off audit-log tail is detected only against a saved checkpoint | Entries removed after the newest checkpoint someone kept (or the newest `[audit-head]` log line) aren't detected | Save the checkpoint after each check, and keep the server logs |
| Scripts allow `'unsafe-inline'` until `CSP_SCRIPT_NONCE=on`, and the policy is report-only until `CSP_MODE=enforce` | Until both are on, the policy limits injected inline script but doesn't stop it | Turn both on ([operations.md](operations.md#rollout)). Styles keep `'unsafe-inline'` by design. |
| Shared database TLS defaults to `require` | Encrypted, but the certificate isn't checked until `verify-full` is set | Set `DATABASE_SSL_MODE=verify-full` |
| No STS, Secrets Manager, KMS envelope encryption or RDS IAM authentication | A product decision: AWS is limited to S3 | See [architecture.md](architecture.md#aws-scope) |
| No on-prem connector | On-prem databases need a customer-provided VPN or TLS endpoint, and the "private network" setting | Connector design in the audit doc, §6 |
