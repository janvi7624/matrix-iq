import { NextRequest, NextResponse } from 'next/server';
import { QueryTypes } from 'sequelize';
import { apiErrorResponse } from '@/lib/apiError';
import { isUuid, sequelize } from '@/lib/db';
import { createOrMergeLead, findDuplicateLead } from '@/lib/leadStore';
import { acquisitionContext } from '@/lib/acquisition/context';
import { auditProspect, deny } from '@/lib/acquisition/http';
import { toLeadInput, validateConvertInput } from '@/lib/acquisition/convert';
import { acquireAiLock, getProspect, listPitches, markConverted, releaseAiLock } from '@/lib/acquisition/store';

export const dynamic = 'force-dynamic';

// POST /api/acquisition/prospects/[id]/convert  { contactName, mobile, email, designation }
//
// Manual hand-off into the existing CRM through createOrMergeLead, unchanged.
// Requires an APPROVED pitch. Converts at most once (converted_at guard), and
// a duplicate mobile/email merges into the existing lead instead of creating
// a second one. A duplicate that belongs to ANOTHER organisation is refused:
// findDuplicateLead is not organisation-filtered while TENANT_SCOPING is not
// 'enforce', and merging into another tenant's lead would leak data.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await acquisitionContext(request, 'convert');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { id } = await params;
  if (!isUuid(id)) return deny(404, 'Not found');
  const { org, viewer } = gate.ctx;
  try {
    const prospect = await getProspect(org, id);
    if (!prospect) return deny(404, 'Not found');
    if (prospect.converted_at) return NextResponse.json({ error: 'Already converted.', leadId: prospect.converted_lead_id }, { status: 409 });
    const approved = (await listPitches(org, id)).find((p) => p.status === 'approved') ?? null;
    if (!approved) return deny(409, 'A pitch must be approved before the prospect is handed to the CRM.');
    const v = validateConvertInput(await request.json().catch(() => null));
    if (!v.ok) return deny(400, v.error);

    if (!(await acquireAiLock(org, id, 60))) return deny(409, 'Another action on this prospect is in progress — try again in a moment.');
    try {
      const duplicate = await findDuplicateLead(v.value.mobile, v.value.email);
      if (duplicate) {
        const [owner] = (await sequelize.query('SELECT organization_id FROM leads WHERE id = :id', { replacements: { id: duplicate.id }, type: QueryTypes.SELECT })) as { organization_id: string }[];
        if (!owner || owner.organization_id !== org) return deny(409, 'That mobile/email matches a lead the CRM cannot merge here. Check the contact details.');
      }
      const result = await createOrMergeLead(toLeadInput(prospect, v.value, { version: approved.version, subject: approved.subject }), viewer.username);
      if (!(await markConverted(org, id, result.record.id, viewer.userId))) return deny(409, 'Already converted.');
      await auditProspect(request, gate.ctx, id, result.merged ? 'Converted — merged into existing CRM lead' : 'Converted — new CRM lead created', { from: prospect.status, to: 'converted', remarks: `lead ${result.record.id}` });
      return NextResponse.json({ ok: true, leadId: result.record.id, merged: result.merged });
    } finally {
      await releaseAiLock(org, id);
    }
  } catch (error) {
    return apiErrorResponse(error);
  }
}
