import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { isUuid } from '@/lib/db';
import { logReply } from '@/lib/acquisition/autonomous';
import { acquisitionContext } from '@/lib/acquisition/context';
import { deny } from '@/lib/acquisition/http';
import { validateReply } from '@/lib/acquisition/reply';
import { getClientIp } from '@/lib/requestIp';

export const dynamic = 'force-dynamic';

// POST { outcome, text? } — the salesperson records how the company replied.
// The pasted text goes to the CRM lead's conversation, never to the audit log.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await acquisitionContext(request, 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { id } = await params;
  if (!isUuid(id)) return deny(404, 'Not found');
  const v = validateReply(await request.json().catch(() => null));
  if (!v.ok) return deny(400, v.error);
  try {
    const { userId, username, role } = gate.ctx.viewer;
    const r = await logReply(gate.ctx.org, id, v, { userId, username, role, ip: getClientIp(request) });
    if (!r.ok) return deny(r.status, r.error);
    return NextResponse.json({ ok: true, withdrawn: r.withdrawn, alerted: r.alerted }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
