import { NextRequest, NextResponse } from 'next/server';
import { summarizeCspReport } from '@/lib/security/cspReport';

// Where browsers send Content-Security-Policy violation reports
// (docs/enterprise-saas-audit.md §17). Public — a browser sends them without
// the session. Read with a size cap, reduced to directive + blocked origin +
// page path (never a query string, which can hold tokens), and logged at
// most REPORTS_PER_MINUTE times a minute so it can't be used to flood logs.

const MAX_BYTES = 16 * 1024;
const REPORTS_PER_MINUTE = 60;
let windowStart = 0;
let inWindow = 0;

export async function POST(request: NextRequest) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > MAX_BYTES) return new NextResponse(null, { status: 413 });
  const text = (await request.text().catch(() => '')).slice(0, MAX_BYTES);
  const now = Date.now();
  if (now - windowStart > 60_000) {
    windowStart = now;
    inWindow = 0;
  }
  if (inWindow < REPORTS_PER_MINUTE) {
    for (const line of summarizeCspReport(text)) {
      if (inWindow++ >= REPORTS_PER_MINUTE) break;
      console.warn(`[csp] ${line}`);
    }
  }
  return new NextResponse(null, { status: 204 });
}
