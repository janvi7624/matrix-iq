// Constants and labels for organization database configuration that the
// browser also needs (components/platform/OrgInfrastructurePanel.tsx). No
// imports: lib/infrastructure/databaseConfigRules.ts pulls in Node modules.

export const DATABASE_PROVIDERS = ['nanta_managed', 'customer_managed', 'aws_rds', 'on_prem'] as const;
export type DatabaseProvider = (typeof DATABASE_PROVIDERS)[number];
export const PROVIDER_LABELS: Record<DatabaseProvider, string> = {
  nanta_managed: 'NANTA managed',
  customer_managed: 'Customer managed',
  aws_rds: 'AWS RDS (customer account)',
  on_prem: 'On-premises'
};

export const TLS_MODES = ['disable', 'require', 'verify-full'] as const;
export type TlsMode = (typeof TLS_MODES)[number];

export const DATABASE_STATUSES = ['draft', 'validated', 'ready', 'active', 'disabled', 'error'] as const;
export type DatabaseStatus = (typeof DATABASE_STATUSES)[number];
export const DATABASE_STATUS_LABELS: Record<DatabaseStatus, string> = {
  draft: 'Draft — not tested',
  validated: 'Connection OK — schema behind',
  ready: 'Ready — not in use',
  active: 'Active — serving this organization',
  disabled: 'Disabled',
  error: 'Last check failed'
};

/** Per-bundle pool ceiling the app enforces (the database CHECK allows up to 10). */
export const MAX_POOL_PER_ORG = 5;
