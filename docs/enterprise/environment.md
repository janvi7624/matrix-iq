# Environment variables

These are the variables the enterprise work added or relies on. `.env.example` is the source of truth for **every** variable the app reads, with a comment on each. This page adds what to set at each stage. `tests/unit/enterpriseDocs.test.ts` fails if a variable listed here is missing from `.env.example`.

With every new variable unset, the app behaves as it did before this work: one shared database, shared file storage, no module enforcement, CSP report-only.

## Feature switches

Change these one at a time, in the order in [operations.md](operations.md#rollout), and restart after each change.

| Variable | Values | Default | Turn on when |
|---|---|---|---|
| `TENANT_SCOPING` | `off`, `observe`, `enforce` | `observe` | `enforce` once the logs show no "query with no organization" lines. Never `off` with more than one organization. |
| `MODULE_ENTITLEMENTS` | `off`, `observe`, `enforce` | `observe` | `enforce` once there are no `[entitlements] would deny …` lines (fix the plan or the module's route mapping for each). Run migration `20261217100000` first. |
| `DEDICATED_DATABASES` | empty / `on` | off | Before the first cut-over to a dedicated database. With it off, every organization uses `DATABASE_URL`. **Never turn it off while an organization is cut over**: that organization becomes read-only. Roll it back first. |
| `ORG_STORAGE_ROUTING` | empty / `on` | off | Before activating the first organization storage location. Off: `FILE_STORAGE` as before. |
| `CSP_MODE` | `report-only`, `enforce`, `off` | `report-only` | `enforce` after the `[csp]` logs are quiet. **Read at build time**: rebuild after changing it. |
| `CSP_SCRIPT_NONCE` | `on`, `off` | `off` | After `CSP_MODE=enforce` has run cleanly. Drops `'unsafe-inline'` for scripts: each page request gets a fresh nonce. **Every page then renders per request**, the public ones included. Try it with `CSP_MODE=report-only` first. **Read at build time.** |
| `PLATFORM_MFA` | empty / `required` | optional | `required` once every Platform user has set up two-factor. Sensitive actions (infrastructure, the Platform team) always need a fresh confirmation: a code for someone with two-factor; without it, their sign-in password again — or, with `required`, setting up two-factor first. |

## Database

| Variable | Purpose | Production |
|---|---|---|
| `DATABASE_URL` | The shared database, which is also the control plane | Required |
| `DATABASE_SSL_MODE` | TLS for `DATABASE_URL`: `verify-full`, `require` or `disable`. Empty means `disable` for a local host and `require` for anything else. | **`verify-full`** |
| `DATABASE_POOL_MAX` | Most shared-database connections one app process holds (1–50). Every process counts against the database's limit (100 by default): keep this × the number of processes well under it. Default 5. | 5 |
| `DATABASE_POOL_MIN` | Connections each process keeps open when idle (0–10). Default 0. | 0 |
| `DATABASE_POOL_IDLE_MS` | How long an unused connection stays open before it's given back (1000–600000). Default 10000. | 10000 |
| `DATABASE_SSL_CA` | CA certificate for `verify-full`: a file path, or PEM text with `\n` for newlines | Set it unless Node already trusts the server's CA |
| `RATE_LIMIT_STORE` | Where rate limits and lockouts are counted: `database` (default; `platform_rate_limit_hits`, shared by every instance and kept across restarts) or `memory` (this process only, lost on restart). Any other value refuses every sign-in. | Leave empty (`database`). Run migration `20261227100000` first. |
| `DEDICATED_DB_CONNECTION_BUDGET` | Upper bound on connections across all dedicated-database pools in one process | Default 40. Lower it if the host's Postgres limit is tight. |
| `TEST_DATABASE_URL`, `TEST_DEDICATED_DATABASE_URL`, `TEST_MIGRATION_DATABASE_URL` | Only for the opt-in real-database tests ([testing.md](testing.md#opt-in-real-database-tests)). Each must be a separate, disposable database. | **Never set on a server** |

## Secrets for dedicated databases

A database password is never stored in a configuration column. It is a reference: `env:NAME`, `vault:<id>` or (development only) `local:<id>`.

| Variable | Purpose | Production |
|---|---|---|
| `INFRA_VAULT_KEYS` | Keyring for the app vault (AES-256-GCM). Comma-separated 32-byte keys (base64 or 64 hex). The **first** key seals; any listed key opens. Unset: passwords can't be submitted in the app. | Required to accept passwords in the app. Store it like `ADMIN_SESSION_SECRET`, never in the database or its backups. |
| `INFRA_SECRETS_KEY` | Key for `local:` secrets | **Refused in production.** Development and test only. |
| `INFRA_ALLOW_LOCAL_TARGETS` | `1` lets connection tests reach localhost and private addresses | **Never in production.** Development and test only. |
| *(any name)* | The values behind `env:NAME` references, e.g. `ORG_ACME_DB_PASSWORD` | One per dedicated database that uses an `env:` reference |

Generate a vault key:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Rotate keys with `npm run vault:rekey`; see [operations.md](operations.md#vault-key-rotation).

## File storage

| Variable | Purpose |
|---|---|
| `AWS_S3_ACCESS_KEY_ID`, `AWS_S3_SECRET_ACCESS_KEY` | NANTA's single S3 principal. Already used by `FILE_STORAGE=s3`; organization buckets use the same principal. |
| `AWS_S3_PRINCIPAL_ARN` | That principal's ARN (`arn:aws:iam::<account>:user/<name>`), placed in the bucket policy the Platform generates for customers |

## Platform

| Variable | Purpose |
|---|---|
| `PLATFORM_SESSION_SECRET` | Signs Platform sessions and step-up confirmations. Falls back to `ADMIN_SESSION_SECRET`; use its own value in production. Changing it signs every Platform user out. |
| `ADMIN_SESSION_SECRET` | Required. Signs organization sessions, and the organization header `proxy.ts` hands to the database router. Changing it signs everyone out. |

## Per stage

| Variable | Local development | Staging | Production |
|---|---|---|---|
| `TENANT_SCOPING` | `observe` | `enforce` | `enforce` |
| `MODULE_ENTITLEMENTS` | `observe` | `observe`, then `enforce` | `enforce` after staging |
| `DEDICATED_DATABASES` | off, or `on` to try it | `on` for the rehearsal | `on` before the first cut-over |
| `ORG_STORAGE_ROUTING` | off | `on` with a sandbox bucket | `on` before the first activation |
| `CSP_MODE` | `report-only` | `report-only`, then `enforce` | `enforce` after staging |
| `CSP_SCRIPT_NONCE` | `off` | `on` once `CSP_MODE=enforce` is clean | `on` after staging |
| `RATE_LIMIT_STORE` | empty, or `memory` without the migration | empty (`database`) | empty (`database`) |
| `DATABASE_SSL_MODE` | empty (`disable` locally) | `verify-full` | `verify-full` |
| `INFRA_VAULT_KEYS` | a test key | its own key | its own key |
| `INFRA_SECRETS_KEY`, `INFRA_ALLOW_LOCAL_TARGETS` | allowed | unset | unset |
