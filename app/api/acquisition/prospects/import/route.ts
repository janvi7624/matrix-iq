import { NextRequest, NextResponse } from 'next/server';
import { triggerAcquisitionSweep } from '@/lib/acquisition/autonomous';
import { apiErrorResponse } from '@/lib/apiError';
import { sequelize } from '@/lib/db';
import { acquisitionContext } from '@/lib/acquisition/context';
import { auditProspect, deny } from '@/lib/acquisition/http';
import { planImport } from '@/lib/acquisition/prospectInput';
import { addContact, createBatch, existingKeys, insertProspect, isContactsTableMissing, setBatchCounts } from '@/lib/acquisition/store';

export const dynamic = 'force-dynamic';

const MAX_BYTES = 1_000_000;

// POST /api/acquisition/prospects/import  { csv, filename, commit, contacts }
//   contacts true: contact columns (name, designation, email, phone) are
//   imported onto the prospect. Otherwise a file that has them is refused.
//   commit false (default): validate only — per-row status, nothing written.
//   commit true: writes the VALID rows in one transaction, records a batch,
//   and returns the final summary. Rows that collide at insert time (a
//   concurrent import) are counted as duplicates, never as errors.
export async function POST(request: NextRequest) {
  const gate = await acquisitionContext(request, 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  try {
    const body = await request.json().catch(() => null);
    const csv = typeof body?.csv === 'string' ? body.csv : '';
    const filename = typeof body?.filename === 'string' ? body.filename : 'upload.csv';
    if (!csv) return NextResponse.json({ error: 'No CSV content.' }, { status: 400 });
    if (csv.length > MAX_BYTES) return NextResponse.json({ error: 'File is larger than 1 MB.' }, { status: 413 });

    const { org, viewer } = gate.ctx;
    const plan = planImport(csv, await existingKeys(org), { contacts: body?.contacts === true });
    if (plan.fileErrors.length) return NextResponse.json({ plan }, { status: 422 });
    if (body?.commit !== true) return NextResponse.json({ plan });

    const valid = plan.rows.filter((r) => r.status === 'valid' && r.value);
    if (!valid.length) return NextResponse.json({ plan, created: 0, batchId: null });

    const result = await sequelize.transaction(async (t) => {
      const batchId = await createBatch(org, viewer.userId, filename, { total: plan.summary.total, created: 0, duplicate: plan.summary.duplicateExisting + plan.summary.duplicateInFile, invalid: plan.summary.invalid }, t);
      const ids: string[] = [];
      let raced = 0;
      let contacts = 0;
      for (const row of valid) {
        const id = await insertProspect(org, viewer.userId, row.value!, 'csv', batchId, t);
        if (!id) {
          raced += 1;
          continue;
        }
        ids.push(id);
        if (row.contact && (await addContact(org, viewer.userId, id, row.contact, 'csv', t)).ok) contacts += 1;
      }
      await setBatchCounts(org, batchId, ids.length, plan.summary.duplicateExisting + plan.summary.duplicateInFile + raced, t);
      return { batchId, ids, raced, contacts };
    });
    for (const id of result.ids) await auditProspect(request, gate.ctx, id, 'Prospect imported (CSV)', { to: 'new', remarks: filename });
    triggerAcquisitionSweep(org, true);
    return NextResponse.json({ plan, created: result.ids.length, contactsCreated: result.contacts, duplicatesAtCommit: result.raced, batchId: result.batchId });
  } catch (error) {
    if (isContactsTableMissing(error)) return deny(503, 'Contacts are not set up on this database yet. Nothing was imported.');
    return apiErrorResponse(error);
  }
}
