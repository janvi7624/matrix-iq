import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import { installationRef, normalizeLine, type InvoiceLine } from './invoiceRules';
import { HOSTING_LABEL, HOSTINGS, type Hosting, type ModuleBill } from './modulePricing';

// The installation charge of an organization: charged once, on its next
// subscription invoice. The price is worked out with the subscription
// (lib/platform/modulePricing.ts); what was agreed is kept in
// organizations.profile.installation. Whether it has been charged is never
// stored: it has when a live invoice carries its line, so voiding that
// invoice makes it due again. Server only; control plane.

export interface AgreedInstallation {
  hosting: Hosting;
  /** ₹, once, before GST. 0 = nothing to charge. */
  amount: number;
  /** Hostings the organization already had when this was agreed. */
  done: Hosting[];
}

const isHosting = (v: unknown): v is Hosting => HOSTINGS.includes(v as Hosting);

/** Reads profile.installation safely (jsonb). Pure. */
export function readInstallation(raw: unknown): AgreedInstallation | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (!isHosting(r.hosting)) return null;
  return { hosting: r.hosting, amount: Math.max(0, Number(r.amount) || 0), done: Array.isArray(r.done) ? r.done.filter(isHosting) : [] };
}

/**
 * The hostings an organization has been set up on, so installing them is not
 * charged again. An organization from before there was an installation charge
 * already runs: nothing is owed for where it is now. Pure.
 */
export function installedOn(org: { agreed: AgreedInstallation | null; charged: readonly Hosting[]; ownDatabase: boolean }): Hosting[] {
  const { agreed } = org;
  const on = new Set<Hosting>(agreed ? [...agreed.done, ...org.charged] : org.ownDatabase ? ['cloud', 'onprem'] : ['cloud']);
  if (agreed && !agreed.amount) on.add(agreed.hosting);
  return HOSTINGS.filter((h) => on.has(h));
}

/**
 * What to keep in the profile when a bill becomes the subscription; null =
 * leave it as it is (a bill from before there was an installation charge).
 * `before`: what is kept there now. Pure.
 */
export function agreedInstallation(bill: ModuleBill, installed: readonly Hosting[], before: AgreedInstallation | null): AgreedInstallation | null {
  const { hosting, installation } = bill;
  if (!hosting || !installation) return null;
  // Already charged on the same hosting: keep it, so it is due again if that invoice is voided.
  if (installation.installed && before?.hosting === hosting) return before;
  return { hosting, amount: installation.amount, done: installed.filter((h) => h !== hosting || !installation.amount) };
}

async function select<T>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction }))) as T[];
}

const CHARGED = `SELECT DISTINCT l.source_ref::text FROM platform_invoice_lines l JOIN platform_invoices i ON i.id = l.invoice_id
  WHERE i.status <> 'void' AND l.source_ref LIKE 'installation:%'`;

/** installedOn() of every organization, or of one. */
export async function installedHostings(orgId: string | null = null): Promise<Map<string, Hosting[]>> {
  const rows = await select<{ id: string; installation: unknown; charged: string[]; own_database: boolean }>(
    `SELECT o.id, o.profile->'installation' AS installation,
       ARRAY(${CHARGED} AND i.organization_id = o.id) AS charged,
       EXISTS (SELECT 1 FROM organization_database_configs c
                WHERE c.organization_id = o.id AND c.mode = 'dedicated' AND c.status = 'active' AND c.provider <> 'nanta_managed') AS own_database
     FROM organizations o WHERE CAST(:orgId AS uuid) IS NULL OR o.id = CAST(:orgId AS uuid)`,
    { orgId }
  );
  return new Map(
    rows.map((r) => [r.id, installedOn({ agreed: readInstallation(r.installation), charged: HOSTINGS.filter((h) => r.charged.includes(installationRef(h))), ownDatabase: r.own_database })])
  );
}

export async function installedFor(orgId: string): Promise<Hosting[]> {
  return (await installedHostings(orgId)).get(orgId) ?? [];
}

async function alreadyCharged(orgId: string, sourceRef: string, transaction?: Transaction): Promise<boolean> {
  return (await select(`${CHARGED} AND i.organization_id = :orgId AND l.source_ref = :sourceRef`, { orgId, sourceRef }, transaction)).length > 0;
}

/** The installation line, unless an invoice already carries it. Inside the billing lock, pass its transaction. */
export async function keepIfDue(orgId: string, line: InvoiceLine | null, transaction?: Transaction): Promise<InvoiceLine | null> {
  return line && !(await alreadyCharged(orgId, line.sourceRef, transaction)) ? line : null;
}

/** The installation the organization still has to pay for, as an invoice line before GST; null = none. */
export async function dueInstallation(orgId: string, profile: Record<string, unknown>): Promise<InvoiceLine | null> {
  const agreed = readInstallation(profile.installation);
  if (!agreed?.amount) return null;
  return keepIfDue(
    orgId,
    normalizeLine({ kind: 'other', description: `Installation (one time): ${HOSTING_LABEL[agreed.hosting]}`, quantity: 1, unitPrice: agreed.amount, recurring: false, sourceRef: installationRef(agreed.hosting) })
  );
}
