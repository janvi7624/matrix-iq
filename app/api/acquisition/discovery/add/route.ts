import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { isUuid } from '@/lib/db';
import { triggerAcquisitionSweep } from '@/lib/acquisition/autonomous';
import { acquisitionContext } from '@/lib/acquisition/context';
import { discoveryErrorResponse } from '@/lib/acquisition/discovery/http';
import { addDiscovered } from '@/lib/acquisition/discovery/service';
import { auditProspect, deny } from '@/lib/acquisition/http';

export const dynamic = 'force-dynamic';

// POST /api/acquisition/discovery/add  { searchId, ids }
//
// Only ids are read from the request. Names and websites come from the search
// stored for this organisation.
export async function POST(request: NextRequest) {
  const gate = await acquisitionContext(request, 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { org, viewer } = gate.ctx;
  try {
    const body = await request.json().catch(() => null);
    if (typeof body?.searchId !== 'string' || !isUuid(body.searchId)) return deny(404, 'That search was not found. Search again.');
    const r = await addDiscovered(org, viewer.userId, body.searchId, body.ids);
    if (r.status === 'not_found') return deny(404, 'That search was not found. Search again.');
    if (r.status === 'invalid') return deny(400, r.error);
    for (const c of r.created) await auditProspect(request, gate.ctx, c.id, 'Prospect added (company search)', { to: 'new', remarks: c.companyName });
    if (r.created.length) triggerAcquisitionSweep(org, true);
    return NextResponse.json({ created: r.created.length, duplicates: r.duplicates, rejected: r.rejected });
  } catch (error) {
    return discoveryErrorResponse(error) ?? apiErrorResponse(error);
  }
}
