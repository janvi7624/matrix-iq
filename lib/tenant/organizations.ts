// Organization constants shared by the tenancy layer
// (docs/platform-multi-tenancy-design.md). Client-safe: no db import.

/** NANTA, organization #1 — fixed id, inserted by the 20261205100000 migration. */
export const NANTA_ORG_ID = '00000000-0000-4000-8000-000000000001';

/**
 * Tables that are NOT scoped to an organization. Must match GLOBAL_TABLES in
 * db/migrations/20261205100000-create-organizations-and-tenant-columns.js
 * (tests/unit/tenantTables.test.ts checks both lists against db/models).
 */
export const GLOBAL_TABLES: readonly string[] = ['organizations', 'SequelizeMeta', 'festivals'];

export const ORG_STATUSES = ['trial', 'active', 'past_due', 'suspended', 'cancelled', 'deleted'] as const;
export type OrgStatus = (typeof ORG_STATUSES)[number];
