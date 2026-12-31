import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { resolveVisibilityScope } from '@/lib/departmentScope';
import { listActiveDepartments, departmentsManagedBy } from '@/lib/departmentStore';
import { findUserNameAndDeptByUsername } from '@/lib/userStore';
import { computeDepartmentScore, ScoringDataCache, TeamMember, ScoreResult } from '@/lib/departmentScoring';
import { apiErrorResponse } from '@/lib/apiError';
import { db } from '@/lib/db';
import { configOrgId } from '@/lib/tenant/configOrg';

// Short, TTL-only cache of each department's own ScoreResult — deliberately
// NOT lib/memoCache.ts's cached(), which is reserved for reference data with
// an explicit invalidate() on every write path (see its own header comment).
// There is no single write path to hook for "every table department health
// reads from" — tms_tasks, tms_projects, quotations, reimbursements and more
// all feed it — so this is TTL-only on purpose. That is a safe tradeoff ONLY
// because the UI already tolerates exactly this staleness: Dashboard.tsx
// passes { intervalMs: DEFAULT_REFRESH_MS * 2 } to useAutoRefresh for this
// page specifically (120s — double the shared 60s default), so a cache
// window shorter than that never makes what a viewer sees any staler than
// the page's own refresh cadence already allows — it only collapses however
// many admin/manager viewers poll within that window into ONE real
// computation per department instead of one each.
// Keyed by department NAME (not by viewer or scope), so an org-wide viewer
// and a department manager who both cover e.g. "AI" share the same cache
// entry rather than each paying for their own copy of the same computation.
// That matters because the underlying computation is expensive
// (computeDepartmentScore does several full-table scans per department) and
// this app runs on a hard-capped connection budget: the DB role is capped at
// 20 connections, Sequelize's own pool is 10 per Node process, and
// lib/useAutoRefresh.ts's own comment already names this exact failure mode
// — "multiply [the per-request cost] by 45 active users on a few seconds'
// timer and the refresh is the outage." Every admin/manager polling
// independently was doing exactly that multiplication; this caps it at one
// computation per department per TTL window, no matter how many are watching.
const HEALTH_CACHE_TTL_MS = 60_000;
const healthCache = new Map<string, { result: { department: string } & ScoreResult; expiresAt: number }>();

// Every department asked for, in the same order. Those missing from the cache
// (e.g. right after its first-ever fill, or a TTL expiry) are scored together.
async function cachedDepartmentScores(departments: { id: string; name: string }[]): Promise<({ department: string } & ScoreResult)[]> {
  // Keyed by ORGANIZATION and department id, never the bare name: every new
  // organization is seeded with the same department names (Accounts, AI…),
  // so a name-only key served one organization's gauge — team names and
  // all — to another for up to a minute.
  const org = await configOrgId('department health');
  const now = Date.now();
  const hits = departments.map((d) => healthCache.get(`${org}:${d.id}`)).map((hit) => (hit && hit.expiresAt > now ? hit.result : null));
  const missing = departments.filter((_, i) => !hits[i]);
  if (!missing.length) return hits as ({ department: string } & ScoreResult)[];

  // One read for every missing team, not one per department.
  const teams = await teamsFor(missing.map((d) => d.id));
  // One cache shared by every department in this request — several
  // department names map to the same underlying dataset (e.g. Sales +
  // GEM - Sales, or AV + Robotics + AI), so without it each of these
  // concurrent branches re-runs the same full-table query. See
  // lib/departmentScoring.ts's ScoringDataCache.
  const requestCache: ScoringDataCache = {};
  return Promise.all(
    departments.map(async (d, i) => {
      const hit = hits[i];
      if (hit) return hit;
      const result = { department: d.name, ...(await safeScore(d.name, teams.get(d.id) ?? [], requestCache)) };
      // A failed score is not kept: it would read "Not enough data yet" for a full minute.
      if (!result.formula?.includes('could not be calculated')) healthCache.set(`${org}:${d.id}`, { result, expiresAt: Date.now() + HEALTH_CACHE_TTL_MS });
      return result;
    })
  );
}

async function teamsFor(departmentIds: string[]): Promise<Map<string, TeamMember[]>> {
  const rows = await db.User.findAll({
    where: { departmentId: departmentIds, status: 'active' } as never,
    // `name` is needed by the Accounts scorer, whose payment-queue records
    // identify who paid by display name rather than username.
    attributes: ['id', 'username', 'name', 'departmentId']
  });
  const teams = new Map<string, TeamMember[]>(departmentIds.map((id) => [id, []]));
  for (const r of rows) {
    teams.get(r.get('departmentId') as string)?.push({ id: r.get('id') as string, username: r.get('username') as string, name: (r.get('name') as string) || '' });
  }
  return teams;
}

// One department's data problem must not blank the whole Department Health
// section: Promise.all rejects as a unit, so a single scorer throwing used to
// take every other gauge down with it and the dashboard rendered nothing at
// all (the section is hidden when gauges is empty). Each department is now
// scored independently and a failure degrades to that one gauge reading N/A.
// The error is logged rather than swallowed, so a real fault is still visible
// in the server output instead of silently becoming "no data".
async function safeScore(departmentName: string, team: TeamMember[], cache: ScoringDataCache) {
  try {
    return await computeDepartmentScore(departmentName, team, cache);
  } catch (error) {
    console.error(`[dashboard/health] scoring "${departmentName}" failed:`, error);
    return {
      score: 0,
      band: 'na' as const,
      breakdown: [],
      members: [],
      formula: 'This department’s health could not be calculated — see the server log.'
    };
  }
}

// Dashboard traffic-light gauges: an org-wide viewer gets one gauge per
// active department (that department's team average); a department manager
// gets one gauge for just the department(s) they manage; everyone else gets
// one personal gauge (the same per-department formula, run over a team of
// just themselves). See lib/departmentScoring.ts for the actual formulas.
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const scope = await resolveVisibilityScope(viewer.username);

    if (scope.seesOrgWide) {
      const departments = await listActiveDepartments();
      const gauges = await cachedDepartmentScores(departments);
      return NextResponse.json({ scope: 'org', gauges });
    }

    const managed = await departmentsManagedBy(viewer.username);
    if (managed.length) {
      const gauges = await cachedDepartmentScores(managed);
      return NextResponse.json({ scope: 'department', gauges });
    }

    const deptInfo = await findUserNameAndDeptByUsername(viewer.username);
    const selfTeam: TeamMember[] = [{ id: viewer.userId, username: viewer.username, name: deptInfo?.name || '' }];
    const result = await safeScore(deptInfo?.department || '', selfTeam, {});
    return NextResponse.json({ scope: 'self', gauges: [{ department: deptInfo?.department || 'You', ...result }] });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
