import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden, jsonBody } from '@/lib/hiring/route';
import { changeStage } from '@/lib/hiring/applicationStore';
import { sendCandidateEmail } from '@/lib/hiring/notify';
import { isStage, STAGE_EMAIL, STAGE_LABEL } from '@/lib/hiring/pipeline';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

// HR moves a candidate (shortlist, reject, hold, review, select, hire,
// withdraw, reopen). The matching candidate email is sent ONLY if the HR user
// ticked "Email the candidate" — it is part of this authorised action, never
// automatic.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canDecide) return forbidden('Only HR can change a candidate’s stage.');
    const { id } = await params;
    const body = await jsonBody(request);
    if (!isStage(body.to)) return NextResponse.json({ error: 'Unknown stage' }, { status: 400 });
    const result = await changeStage(id, body.to, { access, note: typeof body.note === 'string' ? body.note : '' });
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'hiring_application', entityId: id, action: `Candidate moved to ${STAGE_LABEL[result.to]}`, previousStatus: STAGE_LABEL[result.from], newStatus: STAGE_LABEL[result.to], ip: getClientIp(request) });
    const kind = STAGE_EMAIL[result.to];
    let email: { status: string; error: string } | null = null;
    if (kind && body.sendEmail === true) {
      email = await sendCandidateEmail(id, kind, { actorId: viewer.userId, message: typeof body.message === 'string' ? body.message.slice(0, 3000) : '' });
    }
    return NextResponse.json({ ok: true, ...result, email });
  });
}
