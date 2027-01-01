import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { apiErrorResponse } from '@/lib/apiError';
import { platformRoute } from '@/lib/platform/routeAuth';
import { findOrganization } from '@/lib/platform/store';
import { changeOrgChat, OrgChatPatch } from '@/lib/platform/orgChat';

// PATCH { userEnabled?, modules? } — the staff chatbot of this organization
// (Platform → Organizations → Chatbot). Never returns chat text or usage.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await platformRoute(request, 'manageOrganizations');
  if (g instanceof NextResponse) return g;
  const { id } = await params;
  const org = isUuid(id) ? await findOrganization(id) : null;
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (org.status === 'deleted') return NextResponse.json({ error: 'Deleted organizations are read-only.' }, { status: 409 });
  const patch = OrgChatPatch.safeParse(await request.json().catch(() => null));
  if (!patch.success) return NextResponse.json({ error: 'Invalid chatbot setting' }, { status: 400 });
  try {
    const { chat, changes } = await changeOrgChat(id, patch.data);
    if (changes.length) await g.audit('Chatbot settings updated', id, { changes });
    return NextResponse.json(chat);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
