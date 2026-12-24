// The newest migration this build expects every database to have run â€” the
// shared one and each dedicated one. A dedicated database whose SequelizeMeta
// is behind this is never routed to (docs/enterprise-saas-audit.md Â§4).
// tests/unit/infrastructure.test.ts fails when a newer migration is added
// without updating this.
export const EXPECTED_SCHEMA_VERSION = '20261229100000-infrastructure-user-directory.js';

/** Is `applied` (the newest SequelizeMeta name) at or past what this build expects? Pure. */
export function schemaIsCurrent(applied: string | null | undefined): boolean {
  return !!applied && applied >= EXPECTED_SCHEMA_VERSION;
}
