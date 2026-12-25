import { NextRequest, NextResponse } from 'next/server';
import { triggerAcquisitionSweep } from '@/lib/acquisition/autonomous';
import { apiErrorResponse } from '@/lib/apiError';
import { acquisitionContext } from '@/lib/acquisition/context';
import { auditProspect, deny } from '@/lib/acquisition/http';
import { PROSPECT_STATUSES, validateProspect } from '@/lib/acquisition/prospectInput';
import { existingKeys, insertProspect, listProspects } from '@/lib/acquisition/store';

export const dynamic = 'force-dynamic';

// GET  /api/acquisition/prospects?q=&status=
// POST /api/acquisition/prospects  — manual company-level prospect
export async function GET(request: NextRequest) {
  const gate = await acquisitionContext(request, 'view');
  if (!gate.ok) return deny(gate.status, gate.error);
  try {
    const sp = request.nextUrl.searchParams;
    const status = sp.get('status') || '';
    const prospects = await listProspects(gate.ctx.org, {
      q: (sp.get('q') || '').trim().slice(0, 100),
      status: (PROSPECT_STATUSES as readonly string[]).includes(status) ? status : ''
    });
    return NextResponse.json({ prospects });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const gate = await acquisitionContext(request, 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  try {
    const body = await request.json().catch(() => null);
    const v = validateProspect(body || {});
    if (!v.ok || !v.value) return NextResponse.json({ error: v.errors.join(' '), errors: v.errors }, { status: 400 });
    const { org, viewer } = gate.ctx;
    const keys = await existingKeys(org);
    if (keys.companyKeys.has(v.value.companyKey) || (v.value.websiteDomain && keys.domains.has(v.value.websiteDomain))) {
      return NextResponse.json({ error: 'This company is already a prospect in your organisation.' }, { status: 409 });
    }
    const id = await insertProspect(org, viewer.userId, v.value, 'manual', null);
    triggerAcquisitionSweep(org, true);
    if (!id) return NextResponse.json({ error: 'This company is already a prospect in your organisation.' }, { status: 409 });
    await auditProspect(request, gate.ctx, id, 'Prospect created (manual)', { to: 'new', remarks: v.value.companyName });
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
