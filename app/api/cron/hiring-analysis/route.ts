import { NextRequest, NextResponse } from 'next/server';
import { cronResponseBody, forEachJobOrganization } from '@/lib/tenant/jobs';
import { timingSafeEqualString } from '@/lib/dailyReportCronAuth';
import { processPendingApplications } from '@/lib/hiring/analysis';

// HR → Hiring safety net: analyses applications whose after-response
// processing never ran (a restart mid-request) or died. Shared-secret auth.
// Safe to run any number of times. Every 5 minutes:
//   */5 * * * * curl -fsS -X POST -H "Authorization: Bearer $DAILY_REPORT_CRON_SECRET" https://your-host/api/cron/hiring-analysis
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function authorize(request: NextRequest): NextResponse | null {
  const secret = process.env.HIRING_CRON_SECRET || process.env.DAILY_REPORT_CRON_SECRET;
  if (!secret) return NextResponse.json({ error: 'The hiring analysis sweep is not configured on this deployment.' }, { status: 503 });
  const header = request.headers.get('authorization') || '';
  const supplied = (header.startsWith('Bearer ') ? header.slice(7) : '') || request.headers.get('x-cron-secret') || '';
  if (!supplied || !timingSafeEqualString(supplied, secret)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return null;
}

async function run(request: NextRequest): Promise<NextResponse> {
  const denied = authorize(request);
  if (denied) return denied;
  const results = await forEachJobOrganization('hiring-analysis', async () => {
    try {
      return await processPendingApplications(5);
    } catch (error) {
      // An organization whose database has not been migrated yet has no hiring tables.
      if (error instanceof Error && error.name === 'HiringNotReadyError') return { processed: 0, results: [] };
      throw error;
    }
  });
  return NextResponse.json(cronResponseBody(results), { status: results.some((r) => r.error) ? 207 : 200 });
}

export async function POST(request: NextRequest) {
  return run(request);
}

export async function GET(request: NextRequest) {
  return run(request);
}
