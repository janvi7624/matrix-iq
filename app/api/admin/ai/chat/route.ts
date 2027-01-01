import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { getClientIp } from '@/lib/requestIp';
import { logAudit } from '@/lib/auditLogStore';
import { canAdministerAi } from '@/lib/ai/aiAccess';
import { changeAiSettings, getAiSettings } from '@/lib/ai/aiSettingsStore';
import type { AiSettings } from '@/lib/ai/types';
import { ChatSwitchPatch, chatReadiness, chatSwitches, chatUsageSince, describeChatChanges, mergeChatSwitches } from '@/lib/chat/adminChatSettings';
import { chatEnvFor } from '@/lib/chat/orgAiKeys';
import { istToday } from '@/lib/chat/user/tools/types';
import { configOrgId } from '@/lib/tenant/configOrg';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';

// /api/admin/ai/chat — the chatbot's switches, limits and usage totals.
// Same strict role list as the other AI admin screens (canAdministerAi, not
// manageSettings). Never returns chat text or who asked what.

export const dynamic = 'force-dynamic';

const USAGE_DAYS = 7;

async function admin(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canAdministerAi(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return viewer;
}

const view = async (ai: AiSettings) => ({
  switches: chatSwitches(ai.chat),
  readiness: chatReadiness(ai, (await chatEnvFor(await configOrgId('chatbot settings'))).env),
  usdToInrRate: ai.usdToInrRate
});

export async function GET(request: NextRequest) {
  const viewer = await admin(request);
  if (viewer instanceof NextResponse) return viewer;
  try {
    const today = istToday();
    const from = new Date(Date.parse(`${today}T00:00:00Z`) - (USAGE_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
    const [ai, usage] = await Promise.all([getAiSettings(), chatUsageSince(from)]);
    return NextResponse.json({ ...(await view(ai)), today, usage, website: (await configOrgId('chatbot settings')) === NANTA_ORG_ID });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  const viewer = await admin(request);
  if (viewer instanceof NextResponse) return viewer;
  const patch = ChatSwitchPatch.safeParse(await request.json().catch(() => null));
  if (!patch.success) return NextResponse.json({ error: 'Invalid chatbot setting' }, { status: 400 });

  try {
    const { before, after } = await changeAiSettings((ai) => ({ chat: mergeChatSwitches(ai.chat, patch.data) }));
    const changes = describeChatChanges(before.chat, after.chat);
    if (changes.length) {
      await logAudit({
        by: viewer.username,
        role: viewer.role,
        entityType: 'department',
        entityId: 'ai-settings',
        action: 'Chatbot settings updated',
        previousStatus: '',
        newStatus: '',
        remarks: changes.join('; '),
        ip: getClientIp(request)
      });
    }
    return NextResponse.json(await view(after));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
