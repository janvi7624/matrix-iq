import { QueryTypes } from 'sequelize';
import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import { getDbUsage, getStorageUsage } from './costs';
import { InvoiceInputError } from './invoiceRules';
import { DEFAULT_INFRA_BILLING, type InfraBilling, type InfraBillingInput, type InfraUsageReading } from './infraBillingRules';

// organization_infrastructure_billing (migration 20261223100000,
// docs/enterprise-saas-audit.md §16). Control plane: raw SQL, unscoped, every
// row names its organization. No row = DEFAULT_INFRA_BILLING ('included').

async function select<T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: QueryTypes.SELECT }))) as T[];
}

interface Row {
  mode: InfraBilling['mode'];
  monthly_amount: string;
  included_db_gb: string;
  db_rate_per_gb: string;
  included_file_gb: string;
  file_rate_per_gb: string;
  maintenance_monthly: string;
  description: string;
  version: number;
  updated_by: string;
  updated_at: string;
}

const num = (v: unknown) => Number(v) || 0;

function fromRow(r: Row): InfraBilling {
  return {
    mode: r.mode,
    monthlyAmount: num(r.monthly_amount),
    includedDbGb: num(r.included_db_gb),
    dbRatePerGb: num(r.db_rate_per_gb),
    includedFileGb: num(r.included_file_gb),
    fileRatePerGb: num(r.file_rate_per_gb),
    maintenanceMonthly: num(r.maintenance_monthly),
    description: r.description || '',
    version: Number(r.version) || 0,
    updatedBy: r.updated_by,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null
  };
}

export async function getInfraBilling(orgId: string): Promise<InfraBilling> {
  const rows = await select<Row>('SELECT * FROM organization_infrastructure_billing WHERE organization_id = :orgId', { orgId });
  return rows[0] ? fromRow(rows[0]) : { ...DEFAULT_INFRA_BILLING };
}

/** Every organization's setting (rows only; an organization without one is 'included'). */
export async function listInfraBilling(): Promise<Map<string, InfraBilling>> {
  const rows = await select<Row & { organization_id: string }>('SELECT * FROM organization_infrastructure_billing');
  return new Map(rows.map((r) => [r.organization_id, fromRow(r)]));
}

/**
 * Saves the setting when `expectedVersion` is still the stored one (0 = never
 * saved), so two people editing at once can't overwrite each other unseen.
 */
export async function saveInfraBilling(orgId: string, input: InfraBillingInput, expectedVersion: number, by: string): Promise<InfraBilling> {
  const values = {
    orgId,
    mode: input.mode,
    monthlyAmount: input.monthlyAmount,
    includedDbGb: input.includedDbGb,
    dbRate: input.dbRatePerGb,
    includedFileGb: input.includedFileGb,
    fileRate: input.fileRatePerGb,
    maintenance: input.maintenanceMonthly,
    description: input.description,
    by: by.slice(0, 255),
    expected: expectedVersion
  };
  const rows =
    expectedVersion === 0
      ? await select<Row>(
          `INSERT INTO organization_infrastructure_billing
             (organization_id, mode, monthly_amount, included_db_gb, db_rate_per_gb, included_file_gb, file_rate_per_gb, maintenance_monthly, description, version, updated_by, updated_at)
           SELECT :orgId, :mode, :monthlyAmount, :includedDbGb, :dbRate, :includedFileGb, :fileRate, :maintenance, :description, 1, :by, NOW()
           WHERE EXISTS (SELECT 1 FROM organizations WHERE id = :orgId)
           ON CONFLICT (organization_id) DO NOTHING
           RETURNING *`,
          values
        )
      : await select<Row>(
          `UPDATE organization_infrastructure_billing SET
             mode = :mode, monthly_amount = :monthlyAmount, included_db_gb = :includedDbGb, db_rate_per_gb = :dbRate,
             included_file_gb = :includedFileGb, file_rate_per_gb = :fileRate, maintenance_monthly = :maintenance,
             description = :description, version = version + 1, updated_by = :by, updated_at = NOW()
           WHERE organization_id = :orgId AND version = :expected
           RETURNING *`,
          values
        );
  if (!rows[0]) throw new InvoiceInputError('Someone else changed this setting meanwhile. Reload and try again.');
  return fromRow(rows[0]);
}

/**
 * The organization's database and file bytes, from the Platform's usage
 * snapshots (shared, cached). A source that can't be read gives null — never
 * 0 — so usage billing refuses rather than undercharges.
 */
export async function infraUsageFor(orgId: string): Promise<InfraUsageReading> {
  const [db, files] = await Promise.all([getDbUsage().catch(() => null), getStorageUsage().catch(() => null)]);
  const dbOk = db && db.byOrg;
  const filesOk = files && files.status !== 'unavailable' && files.byOrg;
  return {
    dbBytes: dbOk ? db.byOrg[orgId]?.bytes ?? 0 : null,
    // A partial file scan may have missed this organization's files: not a reading.
    fileBytes: filesOk && files.status === 'ok' ? files.byOrg[orgId]?.bytes ?? 0 : null,
    asOf: db?.generatedAt ?? files?.generatedAt ?? null
  };
}
