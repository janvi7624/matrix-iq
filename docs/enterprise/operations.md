# Operations: deployment, rollout, migration and rollback

The general release procedure is in [`../../DEPLOYMENT.md`](../../DEPLOYMENT.md) and [`../../ROLLBACK.md`](../../ROLLBACK.md). This page covers what the enterprise work adds. Read DEPLOYMENT.md's **restart strategy** note first: the app caches model definitions for the life of the process, so a schema-adding deploy needs a hard restart.

## Deploying this release

1. **Back up the shared database.** Several migrations' `down()` steps drop tables (see [Rollback](#rollback)). ROLLBACK.md notes that no backup tooling is confirmed for this database, so take one deliberately.
2. **Set the environment** for the target stage ([environment.md](environment.md#per-stage)). Leave the new feature switches at their defaults for the first deploy.
3. **Migrate the shared database:**

   ```bash
   npm ci
   npm run db:migrate      # applies 20261217100000 … 20261228100000
   ```

4. **Build and hard-restart:**

   ```bash
   npm run build           # CSP_MODE is read here
   npm start
   ```

5. **Migrate each dedicated database**, if any exist, to the same schema. A dedicated database whose schema is behind this build is refused (fail closed):

   ```bash
   npm run db:migrate:org -- <organizationId> --status   # list applied / pending
   npm run db:migrate:org -- <organizationId>
   ```

   Then press **Test connection** on the organization's Infrastructure tab. This records the schema version the router checks.
6. **Check:**
   - `GET /api/health`.
   - Sign in to `/platform`.
   - Open Platform → Audit log → **Check integrity**: rows from before this release show as "unchained", and new ones verify.
   - Look for `[entitlements]` and `[csp]` lines in the logs.

With the switches at their defaults, step 6 should show the app behaving exactly as before.

**CI** (`.github/workflows/ci.yml`) runs `npm run db:migrate` against a fresh Postgres 16 container, so every push exercises all twelve migrations, including the audit triggers, on a real database. It also creates three disposable test databases on the same service and runs the real-database tests against them; see [testing.md](testing.md#in-ci).

<a id="rollout"></a>
## Rollout order of the switches

Change one switch per deploy and watch the logs before the next. Every switch can be turned back off with a restart, with the one exception marked below.

| Step | Switch | Before turning it on | Watch for |
|---|---|---|---|
| 1 | `TENANT_SCOPING=enforce` | Run `observe` on staging. No "query with no organization" log lines. | 500s from queries with no organization |
| 2 | Platform owners set up two-factor, then `PLATFORM_MFA=required` | Every Platform user has two-factor | — |
| 3 | `DATABASE_SSL_MODE=verify-full` (+ `DATABASE_SSL_CA`) | Check `npm run db:migrate` connects with it | A start-up failure means the CA or host name is wrong |
| 4 | `MODULE_ENTITLEMENTS=enforce` | Plans assigned. No `[entitlements] would deny …` lines left (fix the plan, or the module's route prefixes). | Users suddenly signed out of one module means a missing grant or mapping |
| 5 | `CSP_MODE=enforce` (rebuild) | A week of `[csp]` lines reviewed on staging | Broken scripts, images or embeds |
| 5b | `CSP_SCRIPT_NONCE=on` (rebuild), first with `CSP_MODE=report-only`, then `enforce` | Step 5 done. Accept that every page, the public ones included, now renders per request. | `[csp]` lines naming `script-src`; slower public pages |
| 6 | `ORG_STORAGE_ROUTING=on` | AWS credentials and `AWS_S3_PRINCIPAL_ARN` set; a sandbox bucket tested end to end | Failed uploads or downloads, and `[storage-router]` log lines |
| 7 | `DEDICATED_DATABASES=on` | `INFRA_VAULT_KEYS` set; a full rehearsal on staging ([below](#moving-an-organization-to-a-dedicated-database)) | Routing errors in the logs |

**Exception:** don't turn `DEDICATED_DATABASES` off while any organization is cut over. Its shared rows are read-only and nothing would route to its database. Roll that organization back first.

## Runbooks

### Moving an organization to a dedicated database

Prerequisites:

- `DEDICATED_DATABASES=on`.
- An empty PostgreSQL database reachable from the app server, with TLS.
- The migration role may set `session_replication_role` (superuser, or `GRANT SET` on PG 15+). Without it, tables with cyclic foreign keys may fail to copy.

1. **Configure.** Platform → Organization → Infrastructure → Database: host, port, database, user, TLS mode and password. The password can be an `env:NAME` reference, or typed in, in which case it goes into the vault. The configuration is saved as a draft. Saving needs **step-up**.

   Or the organization's Super Admin requests it under Administration → Infrastructure. A Platform owner then tests and approves it, and approval also saves a draft.
2. **Create the schema:** `npm run db:migrate:org -- <organizationId>`.
3. **Test connection.** It must pass, and it records the schema version.
4. **Start migration** (step-up). Writes are locked, so users can read but not save, and they see a maintenance notice. The target is validated, the data copied and verified table by table. The result is `verified`, or `failed` with the partial copy removed and the shared data untouched.
5. **Review the verification table** (row counts and checksums per table), then **Cut over** (step-up). From then on, the organization is served from its own database. The shared rows stay, read-only, for the rollback window.
6. **Roll back** at any time during the window (step-up). Changes made in the dedicated database are copied back and verified, and the organization returns to the shared database.

The retained shared rows are never deleted. After the window they simply stay, read-only, in the shared database.

### Moving an organization's files to its own bucket

1. Platform → Organization → Infrastructure → Storage: choose `nanta_dedicated` or `customer_s3`, then bucket, region, optional prefix and KMS key. For a customer bucket, also enter the customer's 12-digit AWS account ID. Saving needs step-up.
2. For a customer bucket, give the customer the generated **bucket policy** and the **ownership file** (`<prefix>.matrixiq-ownership`, containing the shown token).
3. **Test storage:** ownership check, encrypted write, read-back, delete.
4. **Activate** (step-up, within 24 hours of a passing test). New files go to the bucket. Existing files stay where they are and are still read from there.
5. **Disable** makes the location read-only. Nothing is deleted.

<a id="vault-key-rotation"></a>
### Vault key rotation

1. Put the new key **first**: `INFRA_VAULT_KEYS=<new>,<old>`. Restart. New secrets are sealed with `<new>`, and old ones still open.
2. Re-seal the existing secrets:

   ```bash
   npm run vault:rekey              # dry run: counts what would change
   npm run vault:rekey -- --apply   # re-seals, one row per transaction
   ```

3. When it reports 0 left, remove `<old>` and restart.

Losing every key in `INFRA_VAULT_KEYS` makes every vault password unreadable. The affected databases then need their passwords submitted again.

### Monthly billing

1. Platform → Billing & invoices → **Generate** for the month. This drafts subscription invoices, plus separate infrastructure invoices where that mode is set. Running it again creates nothing new.
2. Review the drafts against each organization's Overview preview, then issue them.
3. Record payments as they arrive. A second person verifies each one, which issues the receipt.

Nothing happens automatically to an organization that doesn't pay.

<a id="rollback"></a>
## Rollback

### Code

Follow ROLLBACK.md. With the new switches at their defaults, the previous release runs against the new schema: every change is additive, and no existing column was removed or renamed. **So roll back code and leave the schema in place.** That is the safe default.

Before rolling back code past this release:

- roll back every cut-over organization to the shared database, because the previous release can't route to a dedicated database;
- disable organization storage locations whose files the previous release must read. Files written to organization buckets are reachable only with routing on.

### Feature switches

Set the switch back and restart (`CSP_MODE` needs a rebuild). See the exception for `DEDICATED_DATABASES` above.

### Schema

**Roll back the code first** (ROLLBACK.md): this release's code expects every table below. Then undo one migration at a time, newest first, with `npm run db:migrate:undo`. Rolling back these migrations **destroys data**, so take a backup first, and do it only when the data in these tables is disposable.

| Undo | Effect, and what to check first |
|---|---|
| `20261231100000-platform-quote-requests` | Drops the quotation requests from the pricing page: export them first. Quotations made from them stay. |
| `20261227100000-platform-rate-limits` | **First** set `RATE_LIMIT_STORE=memory` and restart, or every sign-in fails. Drops the counts, so locked accounts and IPs unlock. |
| `20261230100000-subscription-pricing` | Drops the price history, subscription history and subscription quotations: export them first. Price locks and the new list prices stay. To go back to the old list prices, edit the plans in Platform → Plans; organizations stay on their locked prices either way. |
| `20261229100000-infrastructure-user-directory` | Drops NANTA's user directory. Safe: no user record is in it, and the session check falls back to the signed session's organization. Running it again refills it from `users`; users of organizations on their own database are re-added as they sign in. |
| `20261230100000-interior-modular-design` | Drops the ten `imd_*` tables. Interior catalogue, designs and share links are lost; take a backup first. Quotations already created from designs are kept. |
| `20270104100000-chatbot-foundation` | Drops the chat tables, the knowledge trigger and the visibility columns. Chat history and usage totals are lost; knowledge entries stay and all become internal. |
| `20261231100000-imd-furniture-library` | Drops `imd_categories`, `imd_families` and the variant/option columns. Catalogue items, designs, versions and quotations stay; family grouping and chosen options are lost. |
| `20270101100000-acquisition-contacts` | Drops `acquisition_contacts`: every contact saved on a prospect is lost. Prospects, pitches and CRM leads are kept, and the prospect page hides its Contacts section. |
| `20270102100000-acquisition-discovery` | Drops `acquisition_discovery_searches`: only stored search results are lost. Refuses, and changes nothing, while any prospect has source `discovery`. |
| `20270103100000-acquisition-self-approval` | Re-adds the author-is-not-the-decider CHECK on `acquisition_pitches`; nothing is lost. Fails, and changes nothing, if a self-approved or self-rejected pitch exists — undo those decisions first. |
| `20270105100000-hr-hiring` | Drops the twelve `hiring_*` tables. Jobs, candidates, applications, AI analyses, interviews, notes, connectors and the candidate email log are lost; take a backup first. Resume files stay in storage under `hiring/resumes/` and must be deleted separately if required. `ai_runs` rows with purpose `resume_analysis` are kept. |
| `20270106100000-hiring-interviewer-response` | Drops the three `reschedule_*` columns from `hiring_interviewers`. Open reschedule requests are lost; interviewer approvals, rejections and feedback are kept. |
| `20270107100000-imd-design-drawings` | Drops `imd_design_drawings`: uploaded floor plans and the edits made on them are lost. Designs, their rooms and items, versions and quotations are kept. |
| `20270108100000-office-room-assets` | Drops `room_assets` and `asset_rooms`: the office rooms and the item counts in them are lost. Employee asset records are kept. |
| `20270110100000-room-change-requests` | Drops `room_change_requests`: pending office change requests are lost; rooms and items are untouched. |
| `20270111100000-reimbursement-submitted-at` | Drops `reimbursement_sheets.submitted_at`: submitted dates are lost (re-running up() backfills them again from audit_logs). |
| `20270112100000-module-based-pricing` | Drops `platform_module_prices` and the module columns of `platform_quote_requests`: module prices and the price breakdown of module-based requests are lost. Organizations keep being billed from their profile. Roll the code back first: Platform → Pricing and /pricing need the table. |
| `20270113100000-number-series` | Drops `app_config.numberSeries`: new numbers go back to the default prefixes; numbers already given out are untouched. |
| `20270114100000-platform-notifications` | Drops `platform_notifications`, `platform_notification_reads` and `platform_notification_emails`: past notifications and the email list are lost; note the addresses first. The requests they were about are untouched, and subscription requests are still emailed to the Platform team. |
| `20261228100000-infrastructure-file-moves` | Drops the file-move history. No file is touched: copied files stay in both places. Wait until no move is running. |
| `20261226100000-platform-totp-replay` | Drops `totp_last_step`. Safe, but authenticator codes become reusable within their window again. |
| `20261225100000-database-config-vault-refs` | Refuses while any database configuration uses a `vault:` password. Move those to `env:` references first. |
| `20261224160000-products-department` | Drops `products.departmentId`. Safe; products lose their department and the Product Manager screens show the manager's department again. |
| `20261224130000-project-external-technical-team` | Drops `projects.external_technical_team`. External team contacts are lost; export them first if needed. |
| `20261224120000-tms-project-completion-details` | Drops `tms_projects.completion_details`. Every handover record (contacts, serials, report links) is lost; uploaded files stay in storage. Export first. |
| `20261224110000-platform-session-revocation` | Drops `sessions_revoked_at`. Safe. |
| `20261224100000-platform-audit-chain` | Removes the chain columns and the append-only triggers. The foreign keys are **not** restored, and the chain can't be rebuilt afterwards. |
| `20261223100000-organization-infrastructure-billing` | Every organization's infrastructure billing setting is lost. Invoices already drafted keep their lines. |
| `20261222100000-project-department-products` | Drops `projects.department_products`. Every project's product picks are lost. |
| `20261222100000-infrastructure-change-requests` | Every change request is lost. Their vault secrets stay in `infrastructure_secrets`. |
| `20261221100000-database-migrations` | **First** roll back every cut-over organization and wait for no open migration. Undoing it drops the write locks and the migration history. |
| `20261220100000-organization-storage-configs` | **First** disable every organization location. Files already in organization buckets become unreachable to the app, but they are not deleted from S3. |
| `20261219100000-infrastructure-database-routing` | **Never** while an organization is active on a dedicated database. Every database configuration and vault secret is lost. |
| `20261218100000-platform-customizations-billing` | Customizations, milestones, events, releases, invoice lines, **payments and receipts** are lost. One-time invoices get a period, and `partially_paid` becomes `issued`. Export billing records first. |
| `20261217180000-users-demo-approval-sync` | Each manager's sync setting is lost; demos go back to the two-step approval. |
| `20261217120000-create-project-close-requests` | Every close request and its decision trail is lost. Projects already closed stay closed. |
| `20261217100000-platform-module-master` | Module Master edits and every per-organization override are lost. |

To roll back a single organization's data move, use the **Roll back** action, not a schema rollback.
