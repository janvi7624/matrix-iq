import { NextRequest, NextResponse } from 'next/server';
import { cronResponseBody, forEachJobOrganization } from '@/lib/tenant/jobs';
import { timingSafeEqualString } from '@/lib/dailyReportCronAuth';
import { runAcquisitionSweep } from '@/lib/acquisition/autonomous';

// AI Client Acquisition autonomous sweep: researches, scores, matches and
// submits pitches for new prospects (5 per organization per run). Shared-secret auth.
// Every 15 minutes is a good cadence:
//   */15 * * * * curl -fsS -X POST -H "Authorization: Bearer $DAILY_REPORT_CRON_SECRET" https://your-host/api/cron/acquisition-sweep
export const dynamic = 'force-dynamic';

function authorize(request: NextRequest): NextResponse | null {
  const secret = process.env.ACQUISITION_CRON_SECRET || process.env.DAILY_REPORT_CRON_SECRET;
  if (!secret) return NextResponse.json({ error: 'The acquisition scheduler is not configured on this deployment.' }, { status: 503 });
  const header = request.headers.get('authorization') || '';
  const supplied = (header.startsWith('Bearer ') ? header.slice(7) : '') || request.headers.get('x-cron-secret') || '';
  if (!supplied || !timingSafeEqualString(supplied, secret)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return null;
}

async function run(request: NextRequest): Promise<NextResponse> {
  const denied = authorize(request);
  if (denied) return denied;
  const results = await forEachJobOrganization('acquisition-sweep', () => runAcquisitionSweep(), { module: 'leads' });
  return NextResponse.json(cronResponseBody(results), { status: results.some((r) => r.error) ? 207 : 200 });
}

export async function POST(request: NextRequest) {
  return run(request);
}

export async function GET(request: NextRequest) {
  return run(request);
}
