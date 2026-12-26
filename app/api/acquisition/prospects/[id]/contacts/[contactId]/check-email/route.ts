import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { isUuid } from '@/lib/db';
import { acquisitionContext } from '@/lib/acquisition/context';
import { checkEmailAddress, DAILY_CHECK_LIMIT, EmailCheckError } from '@/lib/acquisition/emailCheck';
import { deny } from '@/lib/acquisition/http';
import { getProspect, listContacts, setEmailStatus, takeEmailCheck } from '@/lib/acquisition/store';
import { getClientIp } from '@/lib/requestIp';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const STATUS: Record<EmailCheckError['code'], number> = { not_configured: 503, not_allowed: 503, busy: 503, unavailable: 502 };

// POST — checks one saved contact's email with Amazon SES (paid, no mail sent).
// Allowed on converted prospects: approval converts a prospect at once, and the
// pitch is sent after that.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string; contactId: string }> }) {
  const gate = await acquisitionContext(request, 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { id, contactId } = await params;
  if (!isUuid(id) || !isUuid(contactId)) return deny(404, 'Not found');
  const { org } = gate.ctx;
  try {
    if (!(await getProspect(org, id))) return deny(404, 'Not found');
    const contact = (await listContacts(org, id))?.find((c) => c.id === contactId);
    if (!contact) return deny(404, 'Not found');
    if (!contact.email) return deny(400, 'This contact has no email.');
    if (contact.email_status !== 'unchecked') return NextResponse.json({ status: contact.email_status });
    // Taken before the call, so the limit counts every check that was paid for.
    // No address in it: audit rows are permanent.
    const { userId, username, role } = gate.ctx.viewer;
    if (!(await takeEmailCheck(org, id, DAILY_CHECK_LIMIT, { userId, username, role, ip: getClientIp(request) }))) return deny(429, `Your organisation has used its ${DAILY_CHECK_LIMIT} email checks for the last 24 hours.`);
    const status = await checkEmailAddress(contact.email);
    if (!(await setEmailStatus(org, id, contactId, contact.email, status))) return deny(409, 'The contact changed during the check. Check it again.');
    return NextResponse.json({ status });
  } catch (error) {
    if (error instanceof EmailCheckError) return deny(STATUS[error.code], error.message);
    return apiErrorResponse(error);
  }
}
