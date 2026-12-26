import type { ViewerContext } from '../viewerContext';
import { canAccessProject, findProjectById } from '../projectStore';

// Catalogue: admins, superadmins and privileged roles manage; everyone signed
// in may read (they need it to build a design). Designs: whoever can see the
// project.
export function canManageImdCatalogue(viewer: ViewerContext): boolean {
  return viewer.isPrivileged || viewer.role === 'admin' || viewer.role === 'superadmin';
}

export async function canUseProject(viewer: ViewerContext, projectId: string): Promise<boolean> {
  const project = await findProjectById(projectId);
  return !!project && (await canAccessProject(viewer.username, project));
}
