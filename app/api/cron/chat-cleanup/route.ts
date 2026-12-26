import { NextRequest, NextResponse } from 'next/server';
import { cronResponseBody, forEachJobOrganization } from '@/lib/tenant/jobs';
import { timingSafeEqualString } from '@/lib/dailyReportCronAuth';
import { runChatCleanup } from '@/lib/chat/cleanupJob';

// Chat cleanup, for every organization whatever its status: deletes chats past
// their expiry date, settles cost reservations left open by a crash, deletes
// settled ones older than 7 days. Shared-secret auth. Safe to run any number
// of times. Hourly, so a crash does not hold back the daily limit for long:
//   17 * * * * curl -fsS -X POST -H "Authorization: Bearer $DAILY_REPORT_CRON_SECRET" https://your-host/api/cron/chat-cleanup
export const dynamic = 'force-dynamic';

function authorize(request: NextRequest): NextResponse | null {
  const secret = process.env.CHAT_CLEANUP_CRON_SECRET || process.env.DAILY_REPORT_CRON_SECRET;
  if (!secret) return NextResponse.json({ error: 'The chat cleanup is not configured on this deployment.' }, { status: 503 });
  const header = request.headers.get('authorization') || '';
  const supplied = (header.startsWith('Bearer ') ? header.slice(7) : '') || request.headers.get('x-cron-secret') || '';
  if (!supplied || !timingSafeEqualString(supplied, secret)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return null;
}

async function run(request: NextRequest): Promise<NextResponse> {
  const denied = authorize(request);
  if (denied) return denied;
  const results = await forEachJobOrganization('chat-cleanup', runChatCleanup, { everyStatus: true });
  return NextResponse.json(cronResponseBody(results), { status: results.some((r) => r.error) ? 207 : 200 });
}

export async function POST(request: NextRequest) {
  return run(request);
}

export async function GET(request: NextRequest) {
  return run(request);
}
