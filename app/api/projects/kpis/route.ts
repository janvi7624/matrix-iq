import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { projectStore } from '@/lib/projectStore';
import { siteVisitStore } from '@/lib/siteVisitStore';
import { demoScheduleStore } from '@/lib/demoScheduleStore';
import { countQuotationsForProjects } from '@/lib/quotationStore';
import { apiErrorResponse } from '@/lib/apiError';
import { belongsToClosedProject, closedProjectIds, isProjectClosed } from '@/lib/projectPipeline';

// Aggregated counts for the Dashboard KPI row. Scoped the same way every
// other module is: admin/manager/superadmin see org-wide numbers, a plain
// user/technical account sees only what's built on their own projects.
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const url = new URL(request.url);
    const closingFrom = url.searchParams.get('closingFrom') || '';
    const closingTo = url.searchParams.get('closingTo') || '';

    const [allProjects, siteVisits, demos] = await Promise.all([
      projectStore.listLight(viewer.username, viewer.isPrivileged),
      siteVisitStore.list(viewer.username, viewer.isPrivileged),
      demoScheduleStore.list(viewer.username, viewer.isPrivileged)
    ]);

    // Closing Date filter, applied before every project-derived count below
    // — every existing KPI becomes filter-aware from the same one change,
    // rather than adding a second, parallel "filtered KPI" endpoint.
    const projects = closingFrom || closingTo
      ? allProjects.filter((p) => {
          if (!p.expected_closing_date) return false;
          if (closingFrom && p.expected_closing_date < closingFrom) return false;
          if (closingTo && p.expected_closing_date > closingTo) return false;
          return true;
        })
      : allProjects;

    const today = new Date().toISOString().slice(0, 10);
    const now = Date.now();

    // Won/Lost projects have left the pipeline (lib/projectPipeline.ts):
    // their stage is left as it was, so stage counts check status too, and
    // their visits/demos no longer count as upcoming.
    const closedIds = closedProjectIds(allProjects);
    const openProjects = projects.filter((p) => !isProjectClosed(p));
    const openVisits = siteVisits.filter((v) => !belongsToClosedProject(v, closedIds));
    const siteVisitsToday = openVisits.filter((v) => v.visit_date === today).length;
    const nonFinalDemoStatuses = new Set(['pending_technical', 'pending_manager', 'pending_backoffice', 'ready_for_demo', 'dc_generated', 'material_dispatched']);
    const upcomingDemos = demos.filter((d) => !belongsToClosedProject(d, closedIds) && nonFinalDemoStatuses.has(d.status) && d.scheduled_at && new Date(d.scheduled_at).getTime() > now).length;
    const pendingResponses = openProjects.filter((p) => p.stage === 'customer_response').length;
    const negotiations = openProjects.filter((p) => p.stage === 'negotiation').length;
    // Quotations still in play — not those on deals already decided.
    const quotationsCount = await countQuotationsForProjects(openProjects.map((p) => p.id));
    const wonDeals = projects.filter((p) => p.status === 'won').length;
    const lostDeals = projects.filter((p) => p.status === 'lost').length;
    const decided = wonDeals + lostDeals;
    const conversionRate = decided > 0 ? Math.round((wonDeals / decided) * 100) : 0;

    // Sales dashboard extra
    const upcomingSiteVisits = openVisits.filter((v) => v.status === 'open').length;
    // Manager dashboard extra
    const pendingApprovals = demos.filter((d) => !belongsToClosedProject(d, closedIds) && (d.status === 'pending_technical' || d.status === 'pending_manager')).length;
    const activeProjects = projects.filter((p) => p.status === 'active').length;
    const totalApproxValue = projects.reduce((sum, p) => sum + (typeof p.approx_price === 'number' ? p.approx_price : 0), 0);

    return NextResponse.json({
      totalProjects: projects.length,
      totalApproxValue,
      siteVisitsToday,
      quotationsSent: quotationsCount,
      upcomingDemos,
      pendingResponses,
      negotiations,
      wonDeals,
      lostDeals,
      conversionRate,
      upcomingSiteVisits,
      pendingApprovals,
      activeProjects
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
