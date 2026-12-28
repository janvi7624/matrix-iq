import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden, jsonBody } from '@/lib/hiring/route';
import { overrideRecommendation } from '@/lib/hiring/applicationStore';
import { isBand, BAND_LABEL } from '@/lib/hiring/pipeline';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

// HR overrides (or clears an override of) the AI's match recommendation, with a reason.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canDecide) return forbidden('Only HR can override the AI recommendation.');
    const { id } = await params;
    const body = await jsonBody(request);
    const band = body.band === '' || body.band === null ? '' : isBand(body.band) ? body.band : null;
    if (band === null) return NextResponse.json({ error: 'Choose Strong, Potential or Low match.' }, { status: 400 });
    await overrideRecommendation(id, band, typeof body.reason === 'string' ? body.reason : '', access);
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'hiring_application', entityId: id, action: 'AI recommendation overridden', previousStatus: '', newStatus: band ? BAND_LABEL[band] : 'override cleared', remarks: typeof body.reason === 'string' ? body.reason : '', ip: getClientIp(request) });
    return NextResponse.json({ ok: true });
  });
}
