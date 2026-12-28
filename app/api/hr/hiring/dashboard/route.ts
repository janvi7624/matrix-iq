import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden, INTERVIEWER_ONLY } from '@/lib/hiring/route';
import { getHiringDashboard } from '@/lib/hiring/dashboard';
import { getHiringSettings } from '@/lib/hiring/settingsStore';

// HR → Hiring dashboard figures, scoped to what the viewer may see.
export async function GET(request: NextRequest) {
  return hiringRoute(request, async ({ access }) => {
    if (access.level === 'interviewer') return forbidden(INTERVIEWER_ONLY);
    const [dashboard, settings] = await Promise.all([getHiringDashboard(access), getHiringSettings()]);
    return NextResponse.json({ dashboard, thresholds: settings.thresholds, access });
  });
}
