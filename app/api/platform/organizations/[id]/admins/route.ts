import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { getPlatformViewer } from '@/lib/platform/viewer';
import { findOrganization } from '@/lib/platform/store';
import { listOrgAdmins } from '@/lib/platform/orgAdmins';

// The organization's Admin / Super Admin accounts and their sign-in IDs.
// Readable for a deleted organization too (its page stays viewable, read-only);
// changing them (./[userId]) is refused once deleted.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const org = await findOrganization(id);
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ admins: await listOrgAdmins(id) });
}
