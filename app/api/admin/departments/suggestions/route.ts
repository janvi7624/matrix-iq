import { NextRequest, NextResponse } from 'next/server';
import { listDepartments } from '@/lib/departmentStore';
import { listModuleConfigs } from '@/lib/moduleConfigStore';
import { suggestDepartments } from '@/lib/departmentSuggestions';
import { requireAdminAreaViewer } from '@/lib/adminRouteViewer';
import { apiErrorResponse } from '@/lib/apiError';
import { db } from '@/lib/db';

// Departments this organization probably needs (from its switched-on
// modules) and the ones it has that nobody uses. Read-only: adding and
// removing go through the normal department routes, so their checks apply.
export async function GET(request: NextRequest) {
  const viewer = await requireAdminAreaViewer(request);
  if (viewer instanceof NextResponse) return viewer;
  try {
    const [departments, modules, users] = await Promise.all([
      listDepartments(),
      listModuleConfigs(),
      db.User.findAll({ attributes: ['department'] })
    ]);
    const userCounts = new Map<string, number>();
    for (const u of users) {
      const name = String(u.get('department') || '').toLowerCase();
      if (name) userCounts.set(name, (userCounts.get(name) ?? 0) + 1);
    }
    return NextResponse.json(
      suggestDepartments({
        enabledModules: modules.filter((m) => m.enabled).map((m) => m.key),
        departments: departments.map((d) => ({ id: d.id, name: d.name, managerIds: d.managerIds })),
        userCounts
      })
    );
  } catch (error) {
    return apiErrorResponse(error);
  }
}
