import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth';
import { runAsOrg } from '@/lib/tenant/context';
import { isSameOriginRequest } from '@/lib/chat/sameOrigin';
import { buildChatViewer } from '@/lib/chat/user/chatViewer';
import { deleteOwnedConversation, findOwnedConversation, listMessages } from '@/lib/chat/user/conversationStore';

export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET: the owner's messages (text + {type,id} refs; never tool results).
// Anyone else — including admins — gets 404.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await buildChatViewer(await getSessionFromRequest(request));
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return runAsOrg(viewer.orgId, async () => {
    const conv = await findOwnedConversation(id, viewer.userId);
    if (!conv) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const messages = await listMessages(id, 200);
    return NextResponse.json({ id, title: conv.get('title'), messages: messages.map((m) => ({ id: m.id, role: m.role, content: m.content, incomplete: m.incomplete, refs: m.tool_refs, createdAt: m.created_at })) });
  });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isSameOriginRequest(request.headers)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const viewer = await buildChatViewer(await getSessionFromRequest(request));
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return runAsOrg(viewer.orgId, async () =>
    (await deleteOwnedConversation(id, viewer.userId)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
  );
}
