# Database schema changes

Eleven migrations, applied in order with `npm run db:migrate`. All of them are additive to existing data: no existing column is dropped or renamed, and existing rows keep working with every feature flag off.

Every table below is **control-plane data** in the shared database. The exception is that a dedicated database receives the same schema (the same migration set runs everywhere), but its control-plane tables stay empty and unused there.

The last migration is the **expected schema version** (`EXPECTED_SCHEMA_VERSION` in `lib/infrastructure/schemaVersion.ts`). A dedicated database whose recorded version is older is refused by the router (fail closed). After deploying, run `npm run db:migrate:org -- <id>` for each dedicated database; see [operations.md](operations.md).

## Migration files

| File | Adds | `down()` |
|---|---|---|
| `20261217100000-platform-module-master.js` | `platform_modules`, `organization_module_entitlements`, `platform_plans.archived_at` | Drops both tables and the column. **Loses** Module Master edits and every override. |
| `20261217120000-create-project-close-requests.js` | `project_close_requests` (Sales Project → Close Project → "Other": a manager approves the close; raw SQL in `lib/projectCloseRequestStore.ts`, scoped by `organization_id`) | Drops the table. **Loses** every close request and its decision trail. |
| `20261217180000-users-demo-approval-sync.js` | `users.demo_approval_sync` (per-manager "Sync Manager & Assigned Person Approval" on Demo Schedule; default off) | Drops the column. Every manager goes back to the two-step demo approval. |
| `20261218100000-platform-customizations-billing.js` | `customization_requests`, `customization_milestones`, `customization_events`, `platform_module_releases`, `platform_invoice_lines`, `platform_payments`; new columns on `platform_invoices` | Drops the tables and columns. One-time invoices get a period, and `partially_paid` becomes `issued`. **Loses** customizations, invoice lines, payments and receipts. |
| `20261219100000-infrastructure-database-routing.js` | `infrastructure_secrets`, `organization_database_configs`, `infrastructure_health_checks` | Drops the tables. **Loses** every database configuration and stored secret. |
| `20261220100000-organization-storage-configs.js` | `organization_storage_configs` | Drops it. Files already in organization buckets become unreachable to the app. |
| `20261221100000-database-migrations.js` | `database_migrations`, `database_migration_logs`, `organization_write_locks` | Drops them. **Loses** the migration history and releases every write lock. |
| `20261222100000-infrastructure-change-requests.js` | `infrastructure_change_requests` | Drops it |
| `20261222100000-project-department-products.js` | `projects.department_products` (JSONB, default `{}`: Product Manager products per delivery department; `lib/projectDepartmentProducts.ts`) | Drops the column. **Loses** every project's product picks. |
| `20261223100000-organization-infrastructure-billing.js` | `organization_infrastructure_billing`; index `platform_invoices_org_kind_period` | Drops them |
| `20261224100000-platform-audit-chain.js` | `platform_audit_logs.seq`, `prev_hash`, `hash`; append-only triggers; drops the table's foreign keys | Drops the triggers and columns. The foreign keys are **not** restored. |
| `20261224110000-platform-session-revocation.js` | `platform_users.sessions_revoked_at` | Drops the column |
| `20261224120000-tms-project-completion-details.js` | `tms_projects.completion_details` (JSONB, nullable: TMS Close Project → Completion & Handover record with edit history; `lib/tmsProjectCompletion.ts`) | Drops the column. **Loses** every handover record. Projects stay Completed. |
| `20261224130000-project-external-technical-team.js` | `projects.external_technical_team` (JSONB, default `[]`: outside team doing the technical work; `lib/externalTechnicalTeam.ts`) | Drops the column. **Loses** every external team contact; projects that relied on one for Won keep their status. |
| `20261224160000-products-department.js` | `products.departmentId` (nullable) and index `products_department_id_idx`; backfilled from the catalogue category | Drops the index and column. Product Manager screens fall back to the manager's department. |
| `20261225100000-database-config-vault-refs.js` | Lets `organization_database_configs.secret_ref` hold `vault:` references | Restores the old constraint. Refuses to run while any configuration uses a vault password. |
| `20261226100000-platform-totp-replay.js` | `platform_users.totp_last_step` | Drops the column. Authenticator codes can then be reused within their window again. |
| `20261227100000-platform-rate-limits.js` | `platform_rate_limit_hits` | Drops it. Every count is lost, so locked accounts and IPs unlock. Set `RATE_LIMIT_STORE=memory` first, or sign-ins fail. |
| `20261228100000-infrastructure-file-moves.js` | `infrastructure_file_moves` | Drops it: the move history is lost. No file is touched. |
| `20261229100000-infrastructure-user-directory.js` | `infrastructure_user_directory` (user id → organization, username; filled from `users`) | Drops it. Nothing is lost: users stay in their organizations' databases, and the session check falls back to the signed session's organization. |
| `20261230100000-interior-modular-design.js` | Interior & Modular Design: `imd_catalog_items`, `imd_materials`, `imd_item_options`, `imd_price_lists`, `imd_price_list_rates`, `imd_designs`, `imd_rooms`, `imd_room_items`, `imd_design_versions`, `imd_share_links` (all with `organization_id`) | Drops all ten tables. Interior catalogue, designs, versions and share links are lost; quotations made from designs stay. |
| `20261230100000-subscription-pricing.js` | `platform_price_history`, `platform_subscription_history`, `platform_quotations`. Data: first locks every organization on a standard plan at the prices it pays today (`organizations.profile.priceLock`), then sets the new list prices of Starter, Growth and Business and makes Enterprise quoted | Drops the three tables, losing price and subscription history and every quotation. Price locks and list prices stay: undoing them could reprice customers. |
| `20261231100000-imd-furniture-library.js` | Interior furniture library: `imd_categories`, `imd_families` (organization_id); adds variant columns to `imd_catalog_items` (family_id, variant_label, reference_images, cad_block_path, cad_format, cad_block_name, model_format, option_groups) and `options` to `imd_room_items`; backfills categories from existing item category text | Drops the two tables and the added columns. Families, variant labels, reference images, CAD/3D metadata and chosen options are lost; items, designs and versions stay. |
| `20261231100000-platform-quote-requests.js` | `platform_quote_requests`: “Request a quotation” from the public pricing page, in no organization (Platform → Plans → Quotation requests), linked to the quotation made from it | Drops the table: every quotation request is lost. Export them first. |
| `20270101100000-acquisition-contacts.js` | AI Client Acquisition: `acquisition_contacts` (organization_id; at most two live contacts per prospect; a removed contact is blanked, not hidden) | Drops the table. **Loses** every saved contact. Prospects, pitches and CRM leads stay. |
| `20270102100000-acquisition-discovery.js` | AI Client Acquisition: `acquisition_discovery_searches` (organization_id; stored map searches: cache, daily limit); `acquisition_prospects.source` may be `discovery` | Drops the table. Refuses to run while any prospect came from discovery. |
| `20270103100000-acquisition-self-approval.js` | AI Client Acquisition: drops the `acquisition_pitches` CHECK that the decider differ from the author, so the prospect's sales person may approve their own pitch | Re-adds the CHECK. Fails if any pitch was decided by its own author by then. |
| `20270104100000-chatbot-foundation.js` | Chatbot: `chat_conversations`, `chat_messages`, `chat_feedback`, `chat_usage_daily`, `chat_cost_reservations` (organization_id); adds `visibility`, `public_approved_by_id`, `public_approved_at` to `knowledge_entries` plus a trigger that clears public approval on any edit | Drops the five tables, the trigger and the three columns. Chat history, feedback and usage totals are lost; knowledge entries stay (all become internal). |
| `20270105100000-hr-hiring.js` | HR → Hiring: `hiring_settings`, `hiring_jobs`, `hiring_connectors`, `hiring_candidates`, `hiring_applications`, `hiring_analyses`, `hiring_stage_history`, `hiring_notes`, `hiring_interviews`, `hiring_interviewers`, `hiring_activities`, `hiring_emails` (all with `organization_id`, composite org foreign keys) | Drops all twelve tables. Jobs, candidates, applications, AI analyses, interviews, notes and the email log are lost. Uploaded resume files stay in file storage under `hiring/` until removed. |
| `20270106100000-hiring-interviewer-response.js` | HR → Hiring: `hiring_interviewers.reschedule_proposed_at`, `reschedule_note`, `reschedule_requested_at` — an interviewer's request to move an interview, cleared when HR reschedules or dismisses it. |
| `20270107100000-imd-design-drawings.js` | Interior: `imd_design_drawings` (organization_id): the uploaded DXF floor plan of a design (gzipped, never changed) and the pieces placed on it | Drops the table. Floor plans and the edits made on them are lost; designs, rooms, items, versions and quotations stay. |
| `20270108100000-office-room-assets.js` | HR → Asset Management: `asset_rooms` (the office rooms) and `room_assets` (tables, chairs, ACs, racks, lights and other items in a room, with their count), both with organization_id | Drops both tables: rooms and their items are lost. Employee assets, the Asset Master and handlers stay. |
| `20270110100000-room-change-requests.js` | HR → Asset Management → Office: `room_change_requests` — renames, item edits/deletes and deletes of rooms with items filed by asset handlers, waiting for an admin or the HR manager, with organization_id | Drops the table: pending and decided office change requests are lost. Rooms and items stay as they are. |
| `20270111100000-reimbursement-submitted-at.js` | Reimbursement: `reimbursement_sheets.submitted_at` — when a sheet was last submitted, backfilled from audit_logs submit entries | Drops the column: the submitted date disappears from the Accounts and reimbursement timelines; nothing else changes. |
| `20270112100000-module-based-pricing.js` | Module-based subscriptions: `platform_module_prices` (monthly price and on/off state per sidebar module) and, on `platform_quote_requests`, the organization, source, modules, users, storage, billing cycle and price breakdown of each request, with at most one `active` request per organization | Drops the prices and those columns: module prices and the breakdown of every module-based request are lost. Active and replaced requests become `closed`. Organizations keep the plan and price saved in their profile. |
| `20270113100000-number-series.js` | Application Configuration → Number series: `app_config.numberSeries` — the prefixes an organization changed from the defaults (quotation, TMS, partner, ticket, travel, job, reimbursement, office expense) | Drops the column: new numbers go back to the default prefixes. Numbers already given out stay as they are. |
| `20270114100000-platform-notifications.js` | Platform notifications: `platform_notifications` (one row per event), `platform_notification_reads` (who on the Platform team has read it) and `platform_notification_emails` (extra addresses every notification is emailed to; a mailing list with no link to `platform_users`, so an address on it can't sign in) | Drops the three tables: every notification, the read marks and the email list are lost. |

Read [operations.md § Rollback](operations.md#rollback) before running any `down()` in an environment with real data.

## Module engine (`20261217100000`)

**`platform_modules`**: the Module Master.

| Column | Type | Notes |
|---|---|---|
| `key` | varchar(60) PK | `^[a-z][a-zA-Z0-9-]{1,59}$` |
| `name`, `description`, `category`, `version` | text | |
| `status` | varchar | `draft`, `active`, `deprecated` or `archived` |
| `tier` | varchar | `standard`, `premium` or `custom` |
| `availability` | varchar | `platform`, `shared` or `org_specific`. `org_specific` requires `owner_organization_id`. |
| `owner_organization_id` | uuid FK organizations (RESTRICT) | |
| `price_monthly` | numeric(12,2) | Add-on list price |
| `depends_on`, `nav_keys`, `route_prefixes` | jsonb arrays | What the module needs, and what it gates |
| `sort`, `created_at`, `updated_at`, `updated_by` | | |

**`organization_module_entitlements`**: per-organization overrides.

| Column | Notes |
|---|---|
| `id` uuid PK, `organization_id` FK (CASCADE), `module_key` FK platform_modules | |
| `source` | `assigned`, `promo`, `custom` or `restriction` |
| `effect` | `grant` or `deny`. `deny` exactly when the source is `restriction`. |
| `starts_at`, `expires_at` | `expires_at` must be after `starts_at` |
| `price_monthly`, `reason`, `created_by`, `created_at` | |
| `revoked_at`, `revoked_by` | Revoked rows are kept as history |

Index: `org_module_ent_live_idx`. Plans gain **`platform_plans.archived_at`**.

## Customizations and billing (`20261218100000`)

**`customization_requests`**:

| Columns | Notes |
|---|---|
| `id`, `number` (unique) | |
| `organization_id` FK (RESTRICT) | |
| `title`, `category`, `scope`, `spec` | |
| `priority` | `low`, `normal`, `high` or `urgent` |
| `status` | One of the 12 states listed in [architecture.md](architecture.md#customization-management) |
| `requested_via`, `requested_by` | `requested_via` is `platform` or `organization` |
| `estimate_hours`, `estimated_cost`, `eta`, `assignees` | |
| `one_time_fee`, `discount`, `gst_rate` (0–28) | The discount can't exceed the one-time fee |
| `recurring_fee`, `maintenance_fee` | Money columns are ≥ 0 |
| `module_key` FK platform_modules (SET NULL) | |
| `proposal_sent_at`, `approved_at`, `approved_by`, `delivered_at` | |
| `created_by`, `created_at`, `updated_at` | |

**`customization_milestones`**:

- `request_id` (FK, CASCADE), `title`, `amount` > 0, `due_date`, `sort`;
- `invoice_id` FK platform_invoices (SET NULL).

**`customization_events`**:

- `request_id`;
- `kind`: `status`, `comment`, `attachment`, `proposal`, `decision`, `pricing`, `invoice` or `release`;
- `visibility`: `internal` or `client`;
- `body`, `from_status`, `to_status`, `attachment` (jsonb file reference);
- `actor_type` (`platform`, `organization` or `system`), `actor`, `created_at`.

**`platform_module_releases`**:

- `module_key`, `version` (unique together), `notes`;
- `customization_id`, `released_by`, `released_at`.

**`platform_invoices`**, new columns:

- `kind`: `subscription`, `addon`, `customization`, `infrastructure`, `maintenance` or `other`; default `subscription`;
- `customization_id`, `invoice_date`, `discount`;
- `cgst_amount`, `sgst_amount`, `igst_amount`;
- `seller`, `buyer` (jsonb snapshots, so a later settings change doesn't rewrite an issued invoice);
- `amount_paid`.

Two other changes to `platform_invoices`:

- `status` may now also be `partially_paid`;
- `period_start` and `period_end` became nullable, because one-time invoices have no period.

**`platform_invoice_lines`**:

- `invoice_id` (CASCADE);
- `kind`: `plan`, `extra_employees`, `addon`, `module`, `custom_module`, `customization`, `milestone`, `maintenance`, `infrastructure` or `other`;
- `description`, `quantity`, `unit_price`, `amount`;
- **`recurring`**: a constraint forbids `true` for `customization` and `milestone`;
- `source_ref`, `sort`.

**`platform_payments`**:

- `invoice_id` (RESTRICT), `organization_id`, `amount` > 0;
- `method`: `bank`, `upi`, `cheque`, `cash` or `other`;
- `reference`, `paid_on`, `proof` (jsonb file reference);
- `status`: `pending`, `verified` or `rejected`;
- `receipt_number` (unique, set when verified);
- `recorded_by` / `recorded_at`, `verified_by` / `verified_at`, `rejected_reason`, `notes`.

## Dedicated databases (`20261219100000`)

**`infrastructure_secrets`**: sealed secrets.

| Column | Notes |
|---|---|
| `id`, `organization_id` (CASCADE), `purpose` | |
| `iv`, `tag`, `ciphertext` | AES-256-GCM. No plaintext is ever stored. |
| `key_id` | Which vault key sealed it. Used by `vault:rekey`. |
| `created_by`, `created_at`, `revoked_at` | |

**`organization_database_configs`**: one row per organization.

| Column | Notes |
|---|---|
| `organization_id` PK | |
| `mode` | `shared` or `dedicated`. `dedicated` requires host, database and user. |
| `provider` | `nanta_managed`, `customer_managed`, `aws_rds` or `on_prem` |
| `host`, `port` (1–65535), `database_name`, `username` | |
| `secret_ref`, `ca_cert_ref` | A reference, never the secret. `secret_ref` must match `^(env\|local\|vault\|aws-sm):` (since `20261225100000`). No password column exists. |
| `tls_mode` | `disable`, `require` or `verify-full` (default) |
| `allow_private_network` | Default false |
| `pool_max` (1–10), `statement_timeout_ms` (1 s–10 min) | |
| `status` | `draft`, `validated`, `ready`, `active`, `disabled` or `error`. `active` requires `dedicated` and a `schema_version`. |
| `version` | Optimistic concurrency |
| `schema_version`, `last_checked_at`, `last_check_ok` | |
| `created_by`, `updated_by`, `created_at`, `updated_at` | |

**`infrastructure_health_checks`**:

- `organization_id`, `target` (`database` / `storage`), `config_version`;
- `ok`, `latency_ms`, `server_version`, `tls`, `schema_version`;
- `message` (secrets redacted), `checked_by`, `checked_at`.

## Storage (`20261220100000`)

**`organization_storage_configs`**:

| Column | Notes |
|---|---|
| `organization_id` PK | |
| `mode` | `shared`, `nanta_dedicated` or `customer_s3`. A non-shared mode needs a bucket and region; `customer_s3` also needs `expected_bucket_owner`. |
| `bucket`, `region`, `prefix`, `kms_key_arn` | |
| `expected_bucket_owner` | 12-digit AWS account ID |
| `ownership_token` | The value the customer's ownership file must contain |
| `status` | `draft`, `verified`, `active` or `disabled`. `active` requires `activated_at`. |
| `version`, `activated_at`, `last_checked_at`, `last_check_ok`, `last_check_version` | |
| `created_by`, `updated_by`, `created_at`, `updated_at` | |

## Migration engine (`20261221100000`)

**`database_migrations`**:

- `organization_id`, `direction` (`to_dedicated`), `config_version`;
- `status` (`running`, `verified`, `failed`, `cut_over`, `rolling_back`, `rolled_back` …), `step`;
- `plan`, `source_checksums`, `target_checksums`, `rows_copied`, `error`;
- `started_by`, `cut_over_at`, `cut_over_by`, `retain_until`, `finished_at`.

The unique index `database_migrations_one_open_per_org` allows only one open migration per organization.

**`database_migration_logs`**:

- `migration_id`, `at`, `step`;
- `level` (`info`, `warn` or `error`), `message`, `details`.

**`organization_write_locks`**:

- `organization_id` PK;
- `kind`: `migrating`, or `source_retained` (the shared rows are read-only after cut-over, and stay locked after they are removed);
- `migration_id`, `reason`, `created_at`.

## Organization change requests (`20261222100000`)

**`infrastructure_change_requests`**:

| Column | Notes |
|---|---|
| `id`, `organization_id` | |
| `kind` | `database`, `database_password`, `storage` or `other` |
| `status` | `submitted`, `approved`, `rejected` or `cancelled`. `decided_at` is set exactly when the request is approved or rejected. |
| `details` (jsonb), `message` | |
| `secret_ref` | `vault:` only; the password itself is never stored here |
| `submitted_by`, `decided_by`, `decision_note`, `decided_at` | |
| `last_test`, `created_at`, `updated_at` | |

`infra_cr_one_open` allows one open request per organization and kind.

## Infrastructure billing (`20261223100000`)

**`organization_infrastructure_billing`**:

- `organization_id` PK;
- `mode`: `included`, `monthly_addon`, `usage` or `separate`;
- `monthly_amount`;
- `included_db_gb`, `db_rate_per_gb`, `included_file_gb`, `file_rate_per_gb`;
- `maintenance_monthly`, `description`;
- `version`, `updated_by`, `updated_at`.

Every amount is ≥ 0. Organizations with no row are billed as `included`.

## Audit chain (`20261224100000`)

**`platform_audit_logs`** gains:

- `seq` bigint (unique);
- `prev_hash`, `hash` (SHA-256 hex).

The function `platform_audit_logs_append_only()` and the triggers `platform_audit_logs_no_change` (BEFORE UPDATE OR DELETE) and `platform_audit_logs_no_truncate` refuse every change to existing rows. All foreign keys on the table are dropped, because a cascading delete or SET NULL would rewrite history. Rows written before this migration have `seq` NULL and are reported as "unchained".

## Session revocation (`20261224110000`)

**`platform_users.sessions_revoked_at`** (timestamptz). Platform sessions and step-ups issued before it are refused.

## Vault references in database configurations (`20261225100000`)

This migration fixes a defect from the dedicated-database work. `20261219100000` allowed only `env:`, `local:` and `aws-sm:` in `organization_database_configs.secret_ref`, because it was written before the vault existed. Approving an organization's database or password request stores a `vault:` reference there, so on a real database every such approval would have failed. The constraint now also accepts `vault:`. `tests/unit/schemaConstraints.test.ts` checks the newest definition of this constraint against every reference kind the secret box accepts.

## One-time authenticator codes (`20261226100000`)

**`platform_users.totp_last_step`** (bigint): the newest 30-second TOTP step this person has signed in or confirmed a sensitive action with. A code is accepted only if its step is later, and the step is claimed with one conditional `UPDATE … WHERE totp_last_step IS NULL OR totp_last_step < :step`, so the same code can't be used twice, even by two requests at once. It is cleared whenever the authenticator secret changes.

## Rate limits and lockouts (`20261227100000`)

**`platform_rate_limit_hits`**: one row per counted attempt (`id` bigserial, `bucket`, `hit_at`). It is global, kept in the shared database, and never moved to a dedicated database (the `platform_` prefix).

- **`bucket`** is the SHA-256 (hex) of the limit's key, such as `email:…`, `ip:…` or `infra-net:<organization>`, never the key itself. The CHECK `platform_rate_limit_hits_bucket_check` (`^[0-9a-f]{64}$`) refuses anything else, so no email or IP address is stored.
- **Indexes:** `(bucket, hit_at)` for counting, and `(hit_at)` for pruning.
- **Pruning:** the server deletes rows older than a day every hour. Taking a slot also deletes that key's rows that have left its window.

## File moves (`20261228100000`)

**`infrastructure_file_moves`**: one row per move of an organization's files between NANTA's shared S3 store and its own bucket. It stays in the shared database (the `infrastructure_` prefix).

- **`direction`**: `to_own` (NANTA → the organization's bucket) or `to_nanta` (back). **`status`**: `running`, `done` or `failed`. The partial unique index `ifm_one_running` allows one running move per organization.
- **Progress:** `files_total`, `files_copied`, `files_skipped` (already present with the same size), `bytes_copied`, `step`, `message`, `error`.
- Files are copied, never deleted: the source keeps its copy.
