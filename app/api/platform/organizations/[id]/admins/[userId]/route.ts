import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/requestIp';
import { isUuid } from '@/lib/db';
import { getPlatformViewer, platformCan } from '@/lib/platform/viewer';
import { findOrganization, logPlatformAction } from '@/lib/platform/store';
import { OrganizationInputError } from '@/lib/platform/createOrganization';
import { updateOrgAdmin } from '@/lib/platform/orgAdmins';

// Change an organization admin's username and/or set a new password.
// The new password is returned once and never logged.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string; userId: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!platformCan(viewer, 'manageOrganizations')) return NextResponse.json({ error: 'Only platform owners and admins can change admin sign-in details.' }, { status: 403 });
  const { id, userId } = await params;
  if (!isUuid(id) || !isUuid(userId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const org = await findOrganization(id);
  if (!org || org.status === 'deleted') return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = (await request.json().catch(() => null)) ?? {};
  try {
    const result = await updateOrgAdmin(id, userId, {
      username: typeof body.username === 'string' ? body.username : undefined,
      password: typeof body.password === 'string' ? body.password : undefined,
      generate: body.generate === true,
      mustChangePassword: typeof body.mustChangePassword === 'boolean' ? body.mustChangePassword : undefined
    });
    if (result.changed.length) {
      await logPlatformAction({
        actorId: viewer.id,
        actorEmail: viewer.email,
        organizationId: id,
        action: result.changed.includes('password') ? 'Admin password reset' : 'Admin sign-in updated',
        details: { admin: result.admin.username, changed: result.changed },
        ip: getClientIp(request)
      });
    }
    return NextResponse.json({ admin: result.admin, newPassword: result.newPassword });
  } catch (error) {
    if (error instanceof OrganizationInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
