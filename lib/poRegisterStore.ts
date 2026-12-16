import { QueryTypes } from 'sequelize';
import { sequelize } from './db';
import { sqlOrgId } from './tenant/scoping';
import { PoRegisterInput, PoRegisterRecord } from './poRegisterShared';

// Regular PO Register storage (table po_register_entries — see
// db/migrations/20261203120000-create-po-register.js). Raw SQL, like
// lib/vendorAssessmentStore.ts: a deploy that lands before the migration
// breaks only this module, with a clear message.

export class PoRegisterUnavailableError extends Error {
  constructor() {
    super('PO Register is not set up yet — the database update has not been applied.');
  }
}

async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const e = error as { original?: { code?: string }; parent?: { code?: string } };
    if ((e?.original?.code ?? e?.parent?.code) === '42P01') throw new PoRegisterUnavailableError();
    throw error;
  }
}

const day = (col: string) => `to_char(${col}, 'YYYY-MM-DD') AS ${col}`;
const COLUMNS = `id, ${day('po_date')}, po_number, customer_name, item_description,
  po_qty::float8 AS po_qty, ${day('delivery_date')}, order_status, ${day('dispatch_date')},
  dispatch_qty::float8 AS dispatch_qty, invoice_number, ${day('invoice_date')}, remarks,
  bill_to_address, bill_to_gstin, bill_to_state, bill_to_contact, ship_to_address, ship_to_gstin, ship_to_state, reference_no, payment_terms, delivery_terms, dispatched_through, destination, other_references, item_note, unit, tax_mode, customer_pan, contact_details,
  unit_rate::float8 AS unit_rate, tax_percent::float8 AS tax_percent, line_items, dispatches,
  created_by, created_by_name, created_at, updated_at`;

// Oldest PO first, so Sr No (the row's position) follows the register's
// natural order and stays stable as new POs are added at the end.
const ORDER = 'ORDER BY po_date ASC, created_at ASC';

export async function listPoRegister(): Promise<PoRegisterRecord[]> {
  const orgId = await sqlOrgId('po register list');
  return run(() =>
    sequelize.query<PoRegisterRecord>(`SELECT ${COLUMNS} FROM po_register_entries WHERE organization_id = :orgId AND deleted_at IS NULL ${ORDER}`, {
      replacements: { orgId },
      type: QueryTypes.SELECT
    })
  );
}

export async function findPoRegisterEntry(id: string): Promise<PoRegisterRecord | null> {
  const orgId = await sqlOrgId('po register find');
  return run(async () => {
    const rows = await sequelize.query<PoRegisterRecord>(`SELECT ${COLUMNS} FROM po_register_entries WHERE id = :id AND organization_id = :orgId AND deleted_at IS NULL`, {
      replacements: { id, orgId },
      type: QueryTypes.SELECT
    });
    return rows[0] ?? null;
  });
}

const FIELDS = [
  'po_date', 'po_number', 'customer_name', 'item_description', 'po_qty', 'delivery_date', 'order_status',
  'dispatch_date', 'dispatch_qty', 'invoice_number', 'invoice_date', 'remarks',
  'bill_to_address', 'bill_to_gstin', 'bill_to_state', 'bill_to_contact', 'ship_to_address', 'ship_to_gstin', 'ship_to_state', 'reference_no', 'payment_terms', 'delivery_terms', 'dispatched_through', 'destination', 'other_references', 'item_note', 'unit', 'tax_mode', 'customer_pan', 'contact_details', 'unit_rate', 'tax_percent'
] as const;

export async function createPoRegisterEntry(input: PoRegisterInput, by: { id: string; name: string }): Promise<PoRegisterRecord> {
  const orgId = await sqlOrgId('po register create');
  return run(async () => {
    const [rows] = await sequelize.query(
      `INSERT INTO po_register_entries (${FIELDS.join(', ')}, line_items, dispatches, created_by, created_by_name, organization_id)
       VALUES (${FIELDS.map((f) => `:${f}`).join(', ')}, CAST(:line_items AS jsonb), CAST(:dispatches AS jsonb), :created_by, :created_by_name, :orgId)
       RETURNING id`,
      {
        replacements: {
          ...input,
          line_items: JSON.stringify(input.line_items ?? []),
          dispatches: JSON.stringify(input.dispatches ?? []),
          created_by: by.id,
          created_by_name: by.name,
          orgId
        }
      }
    );
    const id = (rows as { id: string }[])[0].id;
    return (await findPoRegisterEntry(id))!;
  });
}

export async function updatePoRegisterEntry(id: string, input: PoRegisterInput): Promise<PoRegisterRecord | null> {
  const orgId = await sqlOrgId('po register update');
  return run(async () => {
    await sequelize.query(
      `UPDATE po_register_entries SET ${FIELDS.map((f) => `${f} = :${f}`).join(', ')}, line_items = CAST(:line_items AS jsonb), dispatches = CAST(:dispatches AS jsonb), updated_at = NOW() WHERE id = :id AND organization_id = :orgId AND deleted_at IS NULL`,
      {
        replacements: {
          ...input,
          line_items: JSON.stringify(input.line_items ?? []),
          dispatches: JSON.stringify(input.dispatches ?? []),
          id,
          orgId
        }
      }
    );
    return findPoRegisterEntry(id);
  });
}

export async function deletePoRegisterEntry(id: string): Promise<void> {
  const orgId = await sqlOrgId('po register delete');
  await run(() => sequelize.query('UPDATE po_register_entries SET deleted_at = NOW() WHERE id = :id AND organization_id = :orgId AND deleted_at IS NULL', { replacements: { id, orgId } }));
}
