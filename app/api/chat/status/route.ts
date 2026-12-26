import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth';
import { runAsOrg } from '@/lib/tenant/context';
import { getAiSettings } from '@/lib/ai/aiSettingsStore';
import { filterChatCandidates } from '@/lib/ai/chat/guardedChat';
import { buildChatViewer } from '@/lib/chat/user/chatViewer';
import { refreshPermissionCaches } from '@/lib/chat/user/freshPermissions';
import { userChatProviders } from '@/lib/chat/user/providers';
import { openChatModules } from '@/lib/chat/user/tools/moduleGate';

export const dynamic = 'force-dynamic';

// GET /api/chat/status — whether to show the chat widget at all, and which
// modules this user's suggested questions may come from. Same rules as POST
// /api/chat/user; the stub counts as a provider outside production only.
// The reason it is off is not given.
export async function GET(request: NextRequest) {
  const viewer = await buildChatViewer(await getSessionFromRequest(request));
  if (!viewer) return NextResponse.json({ available: false });
  return runAsOrg(viewer.orgId, async () => {
    const ai = await getAiSettings();
    if (!ai.chat.userEnabled || !filterChatCandidates('internal_chat', userChatProviders(ai.chat), ai).allowed.length) {
      return NextResponse.json({ available: false });
    }
    refreshPermissionCaches(viewer.orgId);
    return NextResponse.json({ available: true, name: viewer.name, modules: await openChatModules(viewer, ai.chat.modules) });
  });
}
