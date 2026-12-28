import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '../auth';
import { findUserById } from '../userStore';
import { resolveIsPrivileged } from '../permissions';
import { isModuleAccessAllowed } from '../moduleConfigStore';
import { HIRING_MODULE_KEY, resolveHiringAccess, type HiringAccess } from './access';

// Server-component gate for every app/hr/hiring/**/page.tsx — the same rule
// as the API (lib/hiring/route.ts): signed in, the module on, and a Hiring
// access level. A viewer without one is sent home rather than shown an empty page.
export async function requireHiringPage(need?: (access: HiringAccess) => boolean): Promise<HiringAccess> {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');
  const user = await findUserById(session.sub);
  if (!user) redirect('/login');
  const isPrivileged = await resolveIsPrivileged(user.role);
  const viewer = { id: user.id, userId: user.id, username: user.username, name: user.name, role: user.role, isPrivileged };
  if (!(await isModuleAccessAllowed(HIRING_MODULE_KEY, viewer))) redirect('/');
  const access = await resolveHiringAccess(viewer).catch(() => null);
  if (!access) redirect('/');
  // Interviewers only work on their own interviews; anything else sends them there.
  if (need && !need(access)) redirect(access.level === 'interviewer' ? '/hr/hiring/interviews' : '/hr/hiring');
  return access;
}

/** Pages an interviewer-level viewer never sees (dashboard, jobs, candidates, pipeline). */
export const notInterviewer = (access: HiringAccess) => access.level !== 'interviewer';
