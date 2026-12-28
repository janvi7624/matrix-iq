import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth';
import { runAsOrg } from '@/lib/tenant/context';
import { isSameOriginRequest } from '@/lib/chat/sameOrigin';
import { buildChatViewer } from '@/lib/chat/user/chatViewer';
import { refreshPermissionCaches } from '@/lib/chat/user/freshPermissions';
import { resolveRecords } from '@/lib/chat/user/records';
import { recordKey } from '@/lib/chat/user/tools/types';
import { getAiSettings } from '@/lib/ai/aiSettingsStore';
import { hiddenAnswers, offeredTools } from '@/lib/chat/user/savedAnswers';
import { openChatModules } from '@/lib/chat/user/tools/moduleGate';
import { SCOPE_ENTRY, deleteOwnedConversation, findOwnedConversation, listMessages } from '@/lib/chat/user/conversationStore';

export const dynamic = 'force-dynamic';
const MESSAGES_SHOWN = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET: the owner's messages (text + record cards, access re-checked now;
// never tool results). An answer built with a lookup the user has since lost
// is sent as hidden, without its text or cards.
// Anyone else — including admins — gets 404.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await buildChatViewer(await getSessionFromRequest(request));
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return runAsOrg(viewer.orgId, async () => {
    const conv = await findOwnedConversation(id, viewer.userId);
    if (!conv) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    refreshPermissionCaches(viewer.orgId);
    const messages = await listMessages(id, MESSAGES_SHOWN);
    const { modules } = (await getAiSettings()).chat;
    const hidden = hiddenAnswers(messages, offeredTools(modules, await openChatModules(viewer, modules)), messages.length === MESSAGES_SHOWN);
    const shown = messages.filter((_, i) => !hidden[i]);
    const cards = await resolveRecords(viewer, shown.flatMap((m) => m.tool_refs ?? []));
    return NextResponse.json({
      id,
      title: conv.get('title'),
      messages: messages.map((m, i) =>
        hidden[i]
          ? { id: m.id, role: m.role, content: '', hidden: true, incomplete: false, records: [], createdAt: m.created_at }
          : { id: m.id, role: m.role, content: m.content, incomplete: m.incomplete, cutOff: !!m.tools_used?.some((t) => t.name === SCOPE_ENTRY && t.cutOff), records: (m.tool_refs ?? []).flatMap((r) => cards.get(recordKey(r)) ?? []), createdAt: m.created_at }
      )
    });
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
