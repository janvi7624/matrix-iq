import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute } from '@/lib/hiring/route';
import { listJobOptions } from '@/lib/hiring/jobStore';
import { listActiveDepartments } from '@/lib/departmentStore';
import { listUsers } from '@/lib/userStore';
import { getHiringSettings } from '@/lib/hiring/settingsStore';

// Pickers for the Hiring screens: jobs (filters), departments and people
// (hiring manager, interviewers), plus the viewer's own rights so the UI only
// offers what the API will accept.
export async function GET(request: NextRequest) {
  return hiringRoute(request, async ({ access, viewer }) => {
    const [jobs, departments, users, settings] = await Promise.all([
      access.level === 'interviewer' ? Promise.resolve([]) : listJobOptions(access),
      access.canManageJobs || access.canDecide ? listActiveDepartments() : Promise.resolve([]),
      access.canManageJobs || access.canDecide ? listUsers() : Promise.resolve([]),
      getHiringSettings()
    ]);
    return NextResponse.json({
      access,
      viewer: { id: viewer.userId, name: viewer.name },
      thresholds: settings.thresholds,
      jobs,
      departments: departments.map((d) => ({ id: d.id, name: d.name })),
      users: users
        .filter((u) => u.status === 'active' && !(u as { partnerId?: string }).partnerId)
        .map((u) => ({ id: u.id, name: u.name || u.username, department: u.department, designation: u.designation }))
        .sort((a, b) => a.name.localeCompare(b.name))
    });
  });
}
