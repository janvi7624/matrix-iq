import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '../auth';
import { findUserById, findUserNameAndDeptByUsername } from '../userStore';
import { resolveIsPrivileged } from '../permissions';
import { isModuleAccessAllowed } from '../moduleConfigStore';
import { CRM_SECTIONS, type CrmSectionKey, type CrmViewer } from '@/components/crm/nav';

// Server-component gate for every app/crm/**/page.tsx. The CRM – Sales
// Workspace is a browser-only demo (no API), so this is its only server
// check: signed in, and the section's sidebar switch (module_config, which
// the Platform controls) on for this user's role and department. Also
// returns which sections the user may open, for the CRM's own navigation.
export async function requireCrmPage(key: CrmSectionKey): Promise<CrmViewer> {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');
  const user = await findUserById(session.sub);
  if (!user) redirect('/login');
  const [isPrivileged, dept] = await Promise.all([resolveIsPrivileged(user.role), findUserNameAndDeptByUsername(user.username)]);
  const viewer = { id: user.id, userId: user.id, username: user.username, name: user.name, role: user.role, isPrivileged, department: dept?.department ?? '' };
  const allowed = await Promise.all(CRM_SECTIONS.map(async (s) => ((await isModuleAccessAllowed(s.key, viewer)) ? s.key : null)));
  const sections = allowed.filter((k): k is CrmSectionKey => k !== null);
  if (!sections.includes(key)) {
    // Another CRM section they can open, else home.
    const fallback = CRM_SECTIONS.find((s) => sections.includes(s.key));
    redirect(fallback ? fallback.href : '/');
  }
  return { name: user.name || user.username, sections };
}
