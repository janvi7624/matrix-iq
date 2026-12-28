import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth';
import { runAsOrg } from '@/lib/tenant/context';
import { buildChatViewer } from '@/lib/chat/user/chatViewer';
import { listOwnedConversations } from '@/lib/chat/user/conversationStore';

export const dynamic = 'force-dynamic';

// GET /api/chat/conversations — the signed-in user's own conversations only.
export async function GET(request: NextRequest) {
  const viewer = await buildChatViewer(await getSessionFromRequest(request));
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return runAsOrg(viewer.orgId, async () => NextResponse.json({ conversations: await listOwnedConversations(viewer.userId) }));
}
