# MatrixIQ enterprise SaaS — documentation

These are the final deliverables of the enterprise SaaS work (brief §17). The full working record is in [`../enterprise-saas-audit.md`](../enterprise-saas-audit.md): the audit, design decisions, and one status section per phase (§9–§17).

| Document | Covers |
|---|---|
| [architecture.md](architecture.md) | How a request finds its organization, modules, database and storage. Every service and screen added. |
| [database-schema.md](database-schema.md) | Every new table and column, the twelve migration files, and what each `down()` does. |
| [api.md](api.md) | Every new or changed API endpoint: method, permission, input, responses. |
| [environment.md](environment.md) | Every environment variable added, with safe values for each stage. |
| [security.md](security.md) | Controls by threat, what is enforced where, and the known gaps. |
| [operations.md](operations.md) | Deployment, the rollout order of the feature flags, organization database migration and every rollback. |
| [testing.md](testing.md) | The automated tests, the brief's 20 required tests, and what has never run against real systems. |

`tests/unit/enterpriseDocs.test.ts` keeps these documents honest. It fails if an endpoint, migration or environment variable is added or removed without the documents following.

## Deliverables (brief §17) and their status

"Built" means: the backend, the UI where one is needed, authorization, database changes and tests all exist, and the unit suite passes. Nothing in this work has run against a real database, a real AWS account or a browser. [testing.md](testing.md#what-has-not-run) lists exactly what still needs real systems.

| # | Deliverable | Status | Where |
|---|---|---|---|
| 1 | Architecture report | Done | [architecture.md](architecture.md) |
| 2 | Updated database schema | Done | [database-schema.md](database-schema.md) |
| 3 | Migration files | Done: 13 files, each with a `down()` | `db/migrations/20261217100000` … `20261228100000` |
| 4 | Backend infrastructure services | Built | `lib/infrastructure/`, [architecture.md](architecture.md#services) |
| 5 | Dynamic module entitlement engine | Built. Ships in `observe` mode until switched to `enforce`. | `lib/entitlements.ts`, Platform → Modules / Plans / Organization → Modules |
| 6 | Customization management | Built | Platform → Customizations; organization: Administration → Customization Requests |
| 7 | External database connections | Built for any reachable PostgreSQL: NANTA-managed, customer-managed, AWS RDS/Aurora by host name, and on-prem over a VPN the customer provides. **No on-prem connector** (design only). | Organization → Infrastructure |
| 8 | AWS infrastructure integration | **Adapted, by a product decision:** AWS is used for S3 file storage only. Not built: STS AssumeRole/ExternalId, Secrets Manager, KMS envelope encryption, RDS IAM authentication. | [architecture.md](architecture.md#aws-scope) |
| 9 | Storage routing | Built: shared, NANTA-dedicated bucket, or the customer's own bucket (bucket policy + expected owner). Existing files are not moved. | `lib/infrastructure/storageRouter.ts` |
| 10 | Platform Super Admin UI | Built | `/platform/*` |
| 11 | Organization Super Admin infrastructure UI | Built | `/settings/infrastructure`, `/settings/billing` |
| 12 | API documentation | Done | [api.md](api.md) |
| 13 | Environment variable documentation | Done | [environment.md](environment.md), `.env.example` |
| 14 | Security documentation | Done | [security.md](security.md) |
| 15 | Deployment instructions | Done | [operations.md](operations.md) |
| 16 | Automated test coverage | Done for unit tests. The real-database tests are written but have **not run**. | [testing.md](testing.md) |
| 17 | Database migration and rollback instructions | Done | [operations.md](operations.md#rollback) |
