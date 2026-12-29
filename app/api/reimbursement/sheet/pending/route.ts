import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { reimbursementSheetStore } from '@/lib/reimbursementSheetStore';
import { apiErrorResponse } from '@/lib/apiError';
import { listDepartmentManagers, isHrDepartmentName } from '@/lib/departmentStore';
import { canApproveFor, directReportIdsForUsername } from '@/lib/reportingManagers';
import { findUserByUsername } from '@/lib/userStore';
import { ReimbursementSheetRecord } from '@/lib/types';

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const [allManagers, directReportIds] = await Promise.all([listDepartmentManagers(), directReportIdsForUsername(viewer.username)]);
    const isSuperRole = viewer.role === 'admin' || viewer.role === 'superadmin';

    const managedDepts = Object.entries(allManagers)
      .filter(([, managers]) => managers.some((m) => m.username === viewer.username))
      .map(([dept]) => dept);

    const isHrManager = managedDepts.some(isHrDepartmentName);
    const isAccountsManager = managedDepts.includes('Accounts') || managedDepts.includes('Finance');
    // Managing a department is no longer the only way to have an approval
    // queue: someone named as a person's reporting manager has one too, even
    // with no department of their own (Mahendra Singh Chauhan holds the plain
    // 'user' role). Gating the branch below on managedDepts alone would have
    // left their queue permanently empty.
    const isDeptManager = managedDepts.length > 0 || directReportIds.length > 0;

    const sheets: ReimbursementSheetRecord[] = [];
    const seen = new Set<string>();

    // The three queues together, each with only the statuses its branch below
    // shows. The accounts queue would otherwise bring every sheet ever paid.
    const [managerSheets, hrSheets, accSheets] = await Promise.all([
      isDeptManager || isSuperRole ? reimbursementSheetStore.listForReviewer('manager', '', ['submitted', 'manager_change_requested']) : [],
      isHrManager || isSuperRole ? reimbursementSheetStore.listForReviewer('hr', '', ['manager_approved', 'hr_change_requested']) : [],
      isAccountsManager || isSuperRole ? reimbursementSheetStore.listForReviewer('accounts', '', ['hr_approved']) : []
    ]);

    // Each branch also keeps that role's own *_change_requested status —
    // the sheet they themselves sent back for changes. Dropping it (the
    // previous behaviour) meant that the moment a manager or HR reviewer
    // asked for a fix, the sheet vanished from every approval queue until
    // the employee resubmitted — invisible to the reviewer waiting on them,
    // to every other reviewer, and to the employee's own notification (it
    // only points at /reimbursement, not the specific month), so a sheet
    // nobody remembered to chase could sit unresubmitted indefinitely. It
    // is included here read-only (components/ReimbursementView.tsx renders
    // no decision panel for *_change_requested — the next move is the
    // employee's), purely so the person who flagged it can still see it is
    // still waiting rather than losing track of it entirely.
    if (isDeptManager || isSuperRole) {
      // Asked once per employee, together, rather than sheet by sheet.
      const mayDecideFor = new Map<string, boolean>();
      if (!isSuperRole) {
        await Promise.all(
          [...new Set(managerSheets.map((s) => s.created_by))].map(async (username) => {
            const creator = await findUserByUsername(username);
            // Ask the same question manager-decide asks, rather than re-deriving
            // it from managedDepts: whoever cannot decide this sheet should not
            // be shown it queued for their approval.
            const mayDecide =
              !!creator && (await canApproveFor({ viewerUsername: viewer.username, employeeId: creator.id, departmentName: creator.department, allManagers }));
            mayDecideFor.set(username, mayDecide);
          })
        );
      }
      for (const s of managerSheets) {
        if (s.status !== 'submitted' && s.status !== 'manager_change_requested') continue;
        if (!isSuperRole && !mayDecideFor.get(s.created_by)) continue;
        if (!seen.has(s.id)) { seen.add(s.id); sheets.push(s); }
      }
    }

    if (isHrManager || isSuperRole) {
      for (const s of hrSheets) {
        if (s.status !== 'manager_approved' && s.status !== 'hr_change_requested') continue;
        if (!seen.has(s.id)) { seen.add(s.id); sheets.push(s); }
      }
    }

    if (isAccountsManager || isSuperRole) {
      for (const s of accSheets) {
        if (s.status !== 'hr_approved') continue;
        if (!seen.has(s.id)) { seen.add(s.id); sheets.push(s); }
      }
    }

    // Oldest period first, not newest — this queue spans every month with
    // something outstanding (listForReviewer itself has no month filter),
    // and a reviewer who only ever looks at the top of the list must see
    // the longest-waiting claims there, not this month's fresh ones with
    // last month's still buried underneath.
    sheets.sort((a, b) => a.year - b.year || a.month - b.month || a.created_at.localeCompare(b.created_at));

    return NextResponse.json({ sheets });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
