import { directReportIdsFor } from '@/lib/reportingManagers';
import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { findUserNameAndDeptByUsername } from '@/lib/userStore';
import { apiErrorResponse } from '@/lib/apiError';
import { countChallanBadge, countDemoBadges, countLeadBadges, countMarketingBadge, countTrips } from '@/lib/menuBadges';
import { isMarketingManager, canAssignLeads } from '@/lib/permissions';
import { departmentBlockedPaths, listVisibleModules } from '@/lib/moduleConfigStore';
import { canUseProductManagerModule } from '@/lib/productManagerStore';
import { resolvePartnerStakeholder } from '@/lib/partnerWorkspaceAccess';
import { findPartnerById } from '@/lib/partnerStore';
import { partnerOnboardingComplete } from '@/lib/partnerOnboarding';
import { PARTNER_ROLE_KEYS } from '@/lib/partnerRoles';
import { listDepartmentManagers, withSharedDepartmentManagers } from '@/lib/departmentStore';
import { getCurrentOrgBranding } from '@/lib/orgBranding';
import { pageRead } from '@/lib/pageRead';
import type { OrgBranding } from '@/lib/orgBrandingShared';

// The organization's branding rides on this payload (lib/shellDataStore.ts),
// so the header logo and the browser-built documents get it with no request
// of their own. Cached 60s server-side, so it adds no query to most calls.
// Never fails the menu: without it the chrome falls back to its defaults.
async function brandingOrNull(): Promise<OrgBranding | null> {
  try {
    return await getCurrentOrgBranding();
  } catch {
    return null;
  }
}

// Sidebar renders on every authenticated page and used to pay for its own
// /api/auth/me call, then — only once that resolved — up to 4 more
// sequential-feeling fetches for nav badges (leads/stats, marketing-requests/
// stats, projects/kpis, backoffice/kpis). One round trip here instead,
// resolving the viewer once and fanning the badge counts out in parallel.
// Deliberately separate from /api/dashboard (which computes a much larger,
// Dashboard-specific payload) — this stays cheap since it runs on every page
// navigation, not just the dashboard.
export async function GET(request: NextRequest) {
  // The access checks below each ask who manages which department; within this
  // one request they share a single answer.
  return withSharedDepartmentManagers(() => buildSidebar(request));
}

async function buildSidebar(request: NextRequest) {
  // One of the few routes genuinely shared by both audiences — it renders the
  // nav for whoever is signed in, so it opts into resolving partners. Every
  // other internal API keeps the deny-by-default (see lib/viewerContext.ts).
  const viewer = await getViewerContext(request, { allowPartner: true });
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    // Partners get their modules and nothing else. Returning early — rather
    // than letting the badge work below run and filtering afterwards — is the
    // point: every one of those queries is an internal-scope read (lead
    // queues, approval backlogs, the Back Office DC pipeline), and none of
    // them should ever be executed on behalf of an external account, however
    // the results would have been filtered.
    if (viewer.partnerId) {
      const partnerModules = await listVisibleModules({
        role: viewer.role,
        username: viewer.username,
        isPrivileged: false,
        partnerId: viewer.partnerId
      });

      // A partner still in onboarding gets ONE nav item. Every other portal
      // page redirects them to /partner/onboarding anyway
      // (lib/partnerPageGuard.ts), and a full sidebar whose every link
      // bounces is the opposite of "not full access yet" — it reads as a
      // broken portal rather than an incomplete signup.
      const [partner, branding] = await Promise.all([findPartnerById(viewer.partnerId), brandingOrNull()]);
      const modules = partner && !partnerOnboardingComplete(partner)
        ? [{
            key: 'partner-onboarding',
            label: 'Onboarding',
            desc: 'Upload your Agreement, NDA, GST and PAN.',
            icon: 'file-text',
            href: '/partner/onboarding',
            section: 'Partner Portal',
            order: 0,
            enabled: true,
            isCustom: false,
            visibleToRoles: [...PARTNER_ROLE_KEYS]
          }]
        : partnerModules;

      return NextResponse.json({
        modules,
        viewer: { username: viewer.username, name: viewer.name, role: viewer.role, isPartner: true },
        badges: {},
        branding
      });
    }

    const isPrivileged = viewer.isPrivileged;
    const isBackOffice = viewer.role === 'backoffice' || isPrivileged;
    const isManagerTier = viewer.role === 'manager' || viewer.role === 'admin' || viewer.role === 'superadmin';

    // Fetched together up front: listVisibleModules (below) needs deptManagers
    // resolved into a boolean BEFORE it's called (team-tasks visibility), and
    // the travel-schedule badge logic further down already needed deptManagers
    // anyway — resolving it here once avoids fetching it a second time there.
    const [user, deptManagers, isPartnerStakeholder, branding, viewerIsProductManager, reportIds] = await Promise.all([
      pageRead('name-dept', viewer.username, () => findUserNameAndDeptByUsername(viewer.username)),
      listDepartmentManagers(),
      // The Partner tile is granted by involvement, not role — resolved here
      // because listVisibleModules is synchronous. See
      // lib/partnerWorkspaceAccess.ts.
      resolvePartnerStakeholder(viewer.userId),
      brandingOrNull(),
      pageRead('product-manager', `${viewer.userId}:${viewer.isPrivileged}`, () => canUseProductManagerModule(viewer.userId, viewer.isPrivileged)),
      // Whose records this viewer follows besides their own. null (not
      // needed) for a viewer who counts every demo and every trip.
      isPrivileged ? null : directReportIdsFor(viewer.userId)
    ]);
    const isDeptManager = Object.values(deptManagers).some((list) => list.some((m) => m.username === viewer.username));

    const countsDemoApprovals = viewer.role === 'engineer' || isManagerTier;

    // The rest is ONE parallel group (this endpoint runs on every page load;
    // each extra sequential stage cost a full database round trip). The badges
    // are counted by the database — lib/menuBadges.ts.
    const [modules, leads, canAssign, marketingBadge, demos, challans, trips, blockedPaths] = await Promise.all([
      listVisibleModules({ role: viewer.role, username: viewer.username, isPrivileged: viewer.isPrivileged, department: user?.department, isDepartmentManager: isDeptManager, isPartnerStakeholder, isProductManager: viewerIsProductManager }),
      countLeadBadges(viewer),
      canAssignLeads(viewer),
      isMarketingManager(viewer).then((isReviewer) => countMarketingBadge(viewer, isReviewer)),
      // Back Office counts every demo; an engineer their own and their reports'.
      countsDemoApprovals || isBackOffice ? countDemoBadges(viewer, isBackOffice ? null : reportIds) : null,
      isBackOffice ? countChallanBadge(viewer) : 0,
      countTrips(viewer, reportIds),
      // Pages of features this department may not see — AppShell refuses them
      // even when opened by URL (lib/modulePathGate.ts).
      departmentBlockedPaths({ isPrivileged: viewer.isPrivileged, department: user?.department ?? '' })
    ]);

    const badges: Record<string, number> = {};
    // One Leads badge, two different jobs, because two different people read
    // it. For a rep it's the calls they owe: leads handed to them that nobody
    // has rung within the SLA (lib/followUp.ts's isLeadUnattended — scoped to
    // leads assigned to THIS viewer, not every unattended lead in their
    // department, which is somebody else's queue and not actionable here).
    // For whoever routes leads it's the cards still sitting unassigned —
    // that's their backlog, and it's invisible to the unattended rule by
    // design, since nobody has been asked to do anything with them yet.
    // The two sets can't overlap (an unassigned lead is never unattended), so
    // a sales manager who also works leads gets both added, not double-counted.
    const leadsBadge = leads.unattended + (canAssign ? leads.unassigned : 0);
    if (leadsBadge) badges.leads = leadsBadge;

    // Sums two different concerns into one nav badge — a reviewer's approval
    // backlog, and anyone's own requests crossing into due-today/overdue —
    // both worth surfacing, neither replacing the other.
    if (marketingBadge) badges['marketing-requests'] = marketingBadge;

    if (demos && countsDemoApprovals && demos.approvals) badges['demo-schedule'] = demos.approvals;

    if (isBackOffice) {
      const count = (demos?.pendingDc ?? 0) + challans;
      if (count) badges.backoffice = count;
    }

    // Travel schedule badge (trips/deptManagers fetched above)
    const isHrMgr = (deptManagers['HR'] || []).some((m) => m.username === viewer.username);
    const isAdminMgr = (deptManagers['Admin'] || deptManagers['Administration'] || []).some((m) => m.username === viewer.username);
    const isAccountsMgr = (deptManagers['Accounts'] || []).some((m) => m.username === viewer.username);
    // 'submitted' waits on the requester's approver (approversFor): their
    // named reporting manager when they have one, else the department
    // manager. So a reporting manager counts their direct reports, and a
    // department manager skips anyone routed to a reporting manager instead.
    const awaitsMe = (createdBy: string | null) =>
      viewer.role === 'admin' || viewer.role === 'superadmin' || isManagerTier || isPrivileged || (!!createdBy && !!reportIds?.includes(createdBy));
    let travelBadge = 0;
    for (const tr of trips) {
      if (tr.status === 'submitted' && awaitsMe(tr.created_by)) travelBadge += tr.n;
      else if (tr.status === 'manager_approved' && (isHrMgr || isPrivileged)) travelBadge += tr.n;
      else if (tr.status === 'hr_reviewed' && (isAdminMgr || isPrivileged)) travelBadge += tr.n;
      else if (tr.status === 'admin_approved' && (isAccountsMgr || isPrivileged)) travelBadge += tr.n;
      else if (tr.status === 'ticket_booking' && (isHrMgr || isPrivileged)) travelBadge += tr.n;
      else if (tr.status === 'changes_requested' && tr.created_by === viewer.userId) travelBadge += tr.n;
    }
    if (travelBadge) badges['travel-schedule'] = travelBadge;

    return NextResponse.json({
      modules,
      blockedPaths,
      viewer: user ? { username: viewer.username, name: user.name, role: viewer.role, department: user.department, designation: user.designation, isPartner: false, isPrivileged: viewer.isPrivileged } : null,
      badges,
      branding
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
