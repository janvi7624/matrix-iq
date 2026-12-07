# Platform panel + multi-organization support — Phase 0 design

Status: **draft for approval**. No code has been written for this yet.
Date: 2026-12-05.

## 1. What we are building

MatrixIQ today runs one company, NANTA. We are adding a **Platform** level above
companies, so one deployment can serve many **organizations** (tenants). Each
organization is on a **plan** that decides its modules and limits. A Platform team
manages organizations from `/platform`.

| Level | Who | Where | Existing? |
|---|---|---|---|
| Platform Owner / Platform team | Us (the MatrixIQ business) | `/platform` on its own host | **New** |
| Organization | A customer company. NANTA becomes org #1 | `{slug}.matrixiq.app` or a custom domain | **New** concept |
| Org Super Admin | Top role *inside* one org | the org's app | Exists (`superadmin`), becomes org-scoped |

The existing `superadmin` role gets **no** platform powers. Platform users are a
separate table with a separate login.

## 2. What the codebase looks like today

These facts were checked in the code, and they decide most of the plan:

- **103 Sequelize models** (`db/models`), plus **9 tables with no model**, used through raw SQL
  (`po_register_entries`, `vendor_assessments`, `employee_appreciations`, `file_objects`,
  `hr_recurring_task_templates`, `hr_task_categories`, `quotation_sequences`,
  `user_quick_actions`, plus a stray `above`). No table has an organization column.
- **Query sites:** about **1,100 `db.Model.*` calls** in 193 files, plus **14 raw `sequelize.query`
  calls** in 9 files. Scoping by hand at each call is not realistic, so it must be automatic
  (§5).
- **Global unique constraints** that must become per-organization:
  - `users.username`
  - `departments.name` and `roles.key`
  - `module_config.key` and `custom_modules.key`
  - `products.sku` and `product_categories.name`
  - `company_celebration_categories.key`
  - `quotations.quotation_number`, `delivery_challans.dc_number`
  - `tms_projects.project_code`, `tms_bom_requests.bom_request_code`, `tms_procurement.procurement_code`
  - and the `quotation_sequences` counter.
- **Session:** a signed token (`lib/auth.ts` `SessionPayload`: sub, username, role,
  isPrivileged, mustChangePassword, partnerId). `proxy.ts` gates routes using token
  claims only, without database access. Partner isolation via `partnerId` is the model to copy.
- **NANTA is hard-coded** in about 30 files:
  - `lib/branding.ts`
  - every PDF and Excel export (`pdf.ts`, `poRegisterPdf.ts`, `deliveryChallanPdf.ts`,
    `expenseVoucherPdf.ts`, `dailyReportPdf.ts`, `demoSummaryExport.ts`, …)
  - `email/notifications.ts`
  - the **product catalogs, which are code**: `lib/data/*` (11 files, about 13 catalogs in
    `lib/catalogRegistry.ts`). Only admin overrides live in the database
    (`product_catalog_overrides`).
- **Hard-coded people and departments:**
  - `adminExpenseAccess.ts` `APPROVER_USERNAME = 'hardik.acharya'`
  - `dailyReportMonthlySummaryJob.ts` `ADMIN_BRIEF_USERNAME = 'mayank'`
  - department names used as logic: `'Back Office'`, `'Sales'`, `'GEM - Sales'`, the TMS
    department list, and the seed names in `departmentStore.ts`
  - `SOP_ORGANISATION` in the environment
- **Background work assumes one company:**
  - the in-app sweep (`lib/dailyReportAutoSweep.ts`), which runs the daily-report sweep,
    monthly summaries, partner reminders, deal follow-up reminders and the sales follow-up
    sheet
  - four `/api/cron/*` routes
- **Caches and storage are not scoped:**
  - `lib/memoCache.ts` keys
  - the client keys: shell data in sessionStorage, and `mx-filter:*` in localStorage
  - upload paths (`lib/fileStorage.ts`, S3 or Supabase)
  - `notifications`, `audit_logs` and `app_config`
- **Plans exist only as marketing content:** `lib/plans.ts` (starter/growth/business/
  enterprise, 19 `ModuleKey`s). Module access is decided per role or department in
  `lib/moduleConfigStore.ts` (`isModuleAccessAllowed`, `listVisibleModules`).
- **Database:** Postgres through Supabase's pooler (transaction pooling). `DATABASE_SCHEMA`
  is already configurable.

## 3. Decisions recommended (please confirm)

| # | Decision | Recommendation | Why |
|---|---|---|---|
| D1 | How an org is identified | **Subdomain** `{slug}.matrixiq.app`, plus **custom domains** later. NANTA keeps `matrix-iq.nantatech.com` as its custom domain | Login knows the org before the username is typed, so usernames can repeat across orgs. Cookies are per-host, so sessions can't cross orgs. |
| D2 | Data layout | **One shared database; every tenant row carries `organization_id`** | One schema and one migration path. A database or schema per org multiplies migrations ×N and fights the Supabase pooler. Keep "dedicated DB" as an Enterprise exception only if a contract demands it. |
| D3 | Isolation mechanism | **Automatic app-level scoping** (request context + Sequelize hooks, fail-closed) now; **Postgres RLS** as a second wall in a later hardening step | RLS needs `SET LOCAL` inside a transaction per request, which is costly and fragile with transaction pooling. App-level scoping is enforceable and testable now. |
| D4 | Platform auth | Separate `platform_users` table, separate cookie, separate host (`platform.matrixiq.app`), **TOTP MFA** required | A leaked org session can never reach `/platform`, and the reverse. |
| D5 | Payment gateway | **Razorpay** (INR, GST invoices). Manual invoicing until Phase 4 | Customers are Indian businesses. |
| D6 | Support access | Impersonation, **read-only by default**, time-boxed (30 min), reason required, banner shown, audited, and the org can switch it off | Support needs to see what the customer sees without silent full control. |
| D7 | One person in several orgs | **No** for v1 (a user belongs to one org; our staff use platform accounts) | Keeps login, session and data scoping simple. Can be added later with a membership table. |

## 4. Data model (new tables, all global)

- `organizations`: id, slug (unique), name, legal_name, status
  (`trial | active | past_due | suspended | cancelled | deleted`), custom_domain (unique,
  nullable), trial_ends_at, owner_user_id, created_at…
- `organization_profiles`: the per-org replacement for `BRAND` and the hard-coded letterhead:
  - display name, logo, colours
  - legal address, GSTIN, PAN
  - PDF letterhead block
  - email sender name and address
  - timezone, financial-year start, currency
  - approver settings (replaces `APPROVER_USERNAME` and the like)
- `plans`: key, name, monthly and yearly price, currency, included module keys, limits (JSON:
  users, partners, storage_gb, emails_month, ai_runs_month, quotations_month, custom_modules),
  trial_days, public (shown on /pricing), sort. Seeded from `lib/plans.ts`.
- `organization_subscriptions`: org, plan, billing cycle, seats, status, current period,
  gateway ids, cancel_at.
- `organization_entitlement_overrides`: org, module key, force on/off; org, limit key, value.
- `organization_usage`: daily counters per org per metric, used for limits and graphs.
- `invoices` and `payments`: from Phase 4.
- `platform_users`: email, name, platform_role (`owner | admin | support | billing`),
  password hash, TOTP secret, status.
- `platform_audit_logs`: append-only. Actor, org, action, before/after, ip, at.
- `impersonation_sessions`: platform user, org, target user, reason, mode, started, ended.
- `feature_flags`, `announcements`: platform-wide or per org/plan.
- `organization_invitations`: org, email, role, token hash, expires_at, accepted_at.

## 5. Tenant scoping (the foundation)

1. **Column:** every tenant table gets `organization_id UUID NOT NULL REFERENCES
   organizations(id)`, indexed, and placed first in composite indexes on hot paths. Child
   tables get it too (denormalised), so scoping never depends on joins.
2. **Request context:** an `AsyncLocalStorage` holds `{ orgId }`.
   - Set it once per request from the host's organization *and* the session's `orgId` claim.
     Both must agree, or the request gets a 401.
   - Entry points: a single `withOrg()` used by `getViewerContext`, page guards and API routes.
3. **Sequelize global hooks** on every tenant model:
   - `beforeFind`, `beforeCount` and the bulk update/destroy hooks add
     `organization_id = ctx.orgId`.
   - `beforeCreate` and `beforeBulkCreate` set it.
   - Includes get the same filter.
   - **No context means an error (fail closed)**, never "all orgs".
4. **Explicit escape hatches** for system work:
   - `runAsOrg(orgId, fn)` for jobs.
   - `runAcrossOrgs(fn)`, platform-only, audited.
5. **Raw SQL:** the 14 call sites are rewritten to take `orgId` as a bound parameter. A lint
   rule plus a unit test flags any new `sequelize.query` that has no org parameter.
6. **Global (unscoped) tables:** the new platform tables, `SequelizeMeta`, `festivals` (a shared
   calendar), and the static country data. Everything else is tenant data, including
   `app_config`, `module_config`, `roles`, `departments`, `audit_logs`, `notifications`,
   `email_unsubscribes`, `meta_integration_configs` and `meta_webhook_events` (routed to an
   org by Meta page id on arrival).
7. **Unique constraints** become `(organization_id, …)` for every column listed in §2.
   `quotation_sequences` and similar counters get an `organization_id` key.
8. **Second wall (later):** Postgres RLS policies on the tenant tables, with
   `SET LOCAL app.org_id` per transaction, once the pooler cost is measured.

## 6. Everything else that must become per-org

- **Session token:** add `orgId` (and `orgSlug`). `proxy.ts` resolves host → org, rejects a
  token for a different org, and blocks suspended orgs (read-only mode or login page).
- **Branding and documents:** `BRAND` and the about 30 hard-coded files read
  `organization_profiles` (server side; passed to the client through the shell data). All PDF,
  Excel and email templates take an `org` argument.
- **Product catalogs:** move the code catalogs (`lib/data/*`) into database tables per org.
  NANTA's catalog is seeded from the current code, and new orgs start empty or from a template.
  *This is the largest single piece outside scoping.*
- **Hard-coded people and departments:** they become org settings.
  - The approver usernames become an "Approvals" settings section.
  - Department-based logic (Sales, Back Office, TMS departments, GEM) becomes "department
    roles": each org maps its own department names to the built-in behaviours.
- **Jobs:** the in-app sweep and the cron routes loop over active orgs and run each inside
  `runAsOrg`. One org failing is logged and does not stop the others. Per-org schedule and
  timezone come from the org profile.
- **Caches:** `memoCache` keys are prefixed with the orgId. Client storage keys
  (`mx-filter:*`, shell data) are prefixed with the org slug.
- **Files:** new uploads go under `orgs/{orgId}/…`. Existing NANTA files stay where they are
  (their rows are NANTA's). Downloads check that the file row's org matches.
- **Email:** sender per org (a verified identity, or the platform sender using the org's
  display name). Unsubscribes are per org.
- **Meta lead ads:** the config is per org. The webhook routes by page id.

## 7. Platform panel (`/platform`)

Separate host, auth (D4) and route tree (`app/platform/*`, `app/api/platform/*`). Nothing
there imports org-scoped stores without `runAsOrg`.

1. **Dashboard:**
   - orgs by status, active users (7 and 30 days)
   - MRR and ARR, trials ending this week, past-due
   - signups, usage near limits, job and email health
2. **Organizations:** a list (search; filter by plan and status) and **Add organization**.
3. **Organization detail tabs:**
   - **Overview:** company details and status.
   - **Plan & billing:** current plan, trial, cycle, seats, invoices, change plan, extend
     trial, coupon.
   - **Modules:** the plan's modules plus force on/off overrides, with a preview of what
     users will see.
   - **Limits & usage:** counters against limits, with history.
   - **Users:** read-only, plus reset Org Super Admin and resend invite.
   - **Branding & settings:** the profile from §4, including the PDF letterhead preview.
   - **Support access:** start an impersonation (D6) and see past sessions.
   - **Audit:** platform actions on this org.
   - **Danger zone:**
     - suspend and reactivate
     - export everything (JSON plus files, as a zip)
     - schedule deletion (30-day grace), then a hard delete with a typed confirmation
4. **Plans & pricing:** an editor for the `plans` table; changes show on /pricing.
5. **Subscriptions & payments** (Phase 4): Razorpay, webhooks, GST invoices, dunning
   (past_due → 7-day grace → suspended), refunds.
6. **Usage report:** orgs near or over their limits.
7. **Feature flags:** platform-wide and per org.
8. **Announcements:** a banner or notification to all orgs, or to selected orgs and plans.
9. **System health:** sweep and cron runs per org, email failures, storage, AI usage and
   cost, recent errors.
10. **Platform team:** platform users and roles (owner, admin, support, billing).
11. **Platform audit log:** append-only.

## 8. Adding ("linking") an organization

From `/platform` → Organizations → **Add organization**. The same pipeline also serves
self-serve signup from `/pricing`, which creates a trial org.

1. **Company details:** name, legal name, slug (checked to be free), GSTIN, address,
   contact.
2. **Plan:** pick a plan, trial length, or a custom contract.
3. **Branding:** optional; can be filled in later.
4. **First Org Super Admin:** enter their email. An invitation email is sent, and the first
   login sets the password (reuses the existing user-created / change-password flow).
5. **Seeding, in one transaction:**
   - default departments and roles
   - `module_config` filtered by the plan
   - daily-report templates
   - an empty or template product catalog
   - the org profile
6. **Activation:** status `trial` or `active`. The org appears on the dashboard. All steps
   are audited.

"Link an existing separately-hosted MatrixIQ through an API key" is **out of scope**:
every org lives in this one deployment.

## 9. Plan enforcement inside an org

- **Modules:** `isModuleAccessAllowed` and `listVisibleModules` add an entitlement check
  (plan modules + overrides, cached per org). The 19 `ModuleKey`s map onto the existing
  `module_config` keys through a table kept in code.
  - A disabled module is hidden in the sidebar, its pages redirect to an "Upgrade" page, and
    its APIs return 403 `{ code: 'plan_required' }`.
- **Limits:** checked where things are created (add user, partner, upload, campaign send,
  AI run, quotation). A banner warns at 80%, creation is blocked at 100%, and the Org Super
  Admin sees an upgrade prompt.
- **Suspended orgs:** read-only, with a banner. Logins work, writes return 423. A cancelled
  org can only log in to export its data.
- **Org "Plan & usage" page:** read-only, for the Org Super Admin, with a "Request upgrade"
  button that notifies the platform.

## 10. Migrating NANTA (zero behaviour change)

1. Create the platform tables. Insert the NANTA organization with a fixed UUID, plus its
   profile, built from today's `BRAND` and letterhead constants.
2. For each tenant table:
   - add a nullable `organization_id`
   - backfill it to NANTA in batches
   - set it `NOT NULL`, add the FK, add the index
3. Swap each unique constraint to the composite form (§5.7).
4. Ship the scoping code in **observe mode**: it adds the filter and *logs* any query that
   has no context, but doesn't throw. Run it on staging and then production for a few days
   and fix every log line.
5. Switch to **enforce mode** (fail closed).
6. Map NANTA's custom domain to org 1. Nothing changes for NANTA users.

Every migration has a working `down`. The NANTA regression suite (the existing 2,756 unit
tests, plus new isolation tests and a manual smoke list) must pass before and after.

## 11. Phases

| Phase | Scope | Exit criteria |
|---|---|---|
| 0 | This doc + decisions | Approved |
| 1 | Org tables; `organization_id` everywhere; context + hooks (observe → enforce); per-org unique keys; raw-SQL rewrite; jobs looping orgs; cache, storage and file prefixes; NANTA migrated as org 1 | NANTA unchanged; isolation tests prove org A can't read or write org B across every API family, file, export, PDF and notification |
| 2 | Platform auth + MFA; `/platform` shell; Organizations list and detail; Add-organization pipeline; org profile replacing `BRAND` and the letterheads | A second test org can be created, logged into, and branded separately |
| 3 | Plans as data; entitlement and limit enforcement; org "Plan & usage" page; DB-backed product catalogs; department-role and approver settings | A Starter org can't reach Business modules; limits block at 100% |
| 4 | Razorpay subscriptions, invoices, dunning | Trial → paid → past_due → suspended runs end to end in sandbox |
| 5 | Impersonation, announcements, feature flags, system health, platform audit UI | — |

Rough size: Phase 1 is the largest piece (it touches about 200 files and every table) and
should be done in reviewable slices, about 20 tables at a time. Phases 2 and 3 are each
roughly the size of one large module.

## 12. Risks

- **A missed query leaks data between orgs.** Mitigation: fail-closed hooks, observe mode
  first, isolation tests per API family, raw-SQL lint, and RLS later.
- **Migrating a live table locks it.** Backfill in batches, and add NOT NULL after the
  backfill using a `NOT VALID` check followed by `VALIDATE`.
- **Hard-coded NANTA logic surfaces late,** in places like scoring, the GEM flows and SOP
  text. Grep list in §2; each one becomes a setting or a NANTA-only feature flag.
- **The catalogs-in-code move** is large and touches the quotation calculators. It is kept
  in its own slice in Phase 3.
- **Background jobs running across orgs** multiply email volume and runtime. Run them per
  org with a concurrency cap, and track health per org.
- **Supabase pooler and RLS:** measure before committing to RLS.

## 13. Questions to answer before Phase 1

1. Confirm the decisions D1–D7 in §3. In particular, is a **subdomain per org** acceptable?
   It needs wildcard DNS and TLS for `*.matrixiq.app`.
2. **Domain:** what is the platform domain (`matrixiq.app`, or something else)?
3. **Product catalogs:** should a new org start **empty**, or **copy a template catalog**?
4. **NANTA-only features:** should GEM Sales, the scoring model and the SOP text become
   settings for every org, or stay NANTA-only behind a flag?
5. **Who are the first platform users,** and who is the Platform Owner?
6. **Billing:** manual invoicing until Phase 4, or should Razorpay be pulled forward?
