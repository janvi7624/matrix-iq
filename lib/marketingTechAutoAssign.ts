import { listDepartmentManagers } from '@/lib/departmentStore';
import { isExactDepartmentMatch } from '@/lib/technicalRoster';
import { isTechnicalMarketingCategory } from '@/lib/marketingRequestHelpers';

/**
 * The default technical verifier for a marketing request: the manager of the
 * department that owns its product category (AV → the AV department's
 * manager, Robotics → Robotics', …).
 *
 * Uses the same category→department matcher the reviewer picker already
 * ranks by (isExactDepartmentMatch), and the same active-managers list
 * Department Master maintains (listDepartmentManagers), so the auto pick
 * always agrees with who the picker would show as the specialist manager.
 *
 * Returns null when the category needs no technical review, or when no
 * matching department has an active manager — the request then simply stays
 * unassigned for the Marketing Manager to pick, exactly as before.
 */
export async function resolveCategoryDepartmentManager(
  category: string
): Promise<{ id: string; username: string; name: string } | null> {
  if (!category || !isTechnicalMarketingCategory(category as never)) return null;
  try {
    const byDepartment = await listDepartmentManagers();
    for (const [departmentName, managers] of Object.entries(byDepartment)) {
      if (managers.length && isExactDepartmentMatch(departmentName, category)) return managers[0];
    }
  } catch {
    // Department lookup failing must never block creating or sending a request.
  }
  return null;
}
