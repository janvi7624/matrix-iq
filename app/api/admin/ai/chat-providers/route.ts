import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { getClientIp } from '@/lib/requestIp';
import { logAuditOrThrow } from '@/lib/auditLogStore';
import { canAdministerAi } from '@/lib/ai/aiAccess';
import { changeAiSettings, getAiSettings } from '@/lib/ai/aiSettingsStore';
import type { AiSettings } from '@/lib/ai/types';
import { applyChatProviderPatch, ChatProviderPatch, chatProviderRows, describeChatProviderChanges, priceWithoutModel } from '@/lib/chat/adminChatProviders';

// /api/admin/ai/chat-providers — which AI provider may receive chat data.
// Admin and superadmin may look; only a superadmin may change anything. The
// change and its audit entry are saved together or not at all.

export const dynamic = 'force-dynamic';

const view = (ai: AiSettings, role: string) => ({ providers: chatProviderRows(ai), maxOutputTokens: ai.chat.maxOutputTokens, canEdit: role === 'superadmin' });

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canAdministerAi(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  try {
    return NextResponse.json(view(await getAiSettings(), viewer.role));
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (viewer.role !== 'superadmin') return NextResponse.json({ error: 'Only a superadmin can change chat providers' }, { status: 403 });
  const patch = ChatProviderPatch.safeParse(await request.json().catch(() => null));
  if (!patch.success) return NextResponse.json({ error: 'Invalid chat provider setting' }, { status: 400 });

  try {
    if (priceWithoutModel(await getAiSettings(), patch.data)) return NextResponse.json({ error: 'Set a model before its price' }, { status: 400 });
    const { after } = await changeAiSettings(
      (ai) => applyChatProviderPatch(ai, patch.data),
      async (before, saved, transaction) => {
        const changes = describeChatProviderChanges(before, saved);
        if (!changes.length) return;
        const confirmed = 'confirmed' in patch.data && patch.data.confirmed;
        await logAuditOrThrow(
          {
            by: viewer.username,
            role: viewer.role,
            entityType: 'department',
            entityId: 'ai-settings',
            action: 'Chat provider updated',
            previousStatus: '',
            newStatus: '',
            remarks: changes.join('; ') + (confirmed ? '; data notice confirmed' : ''),
            ip: getClientIp(request)
          },
          transaction
        );
      }
    );
    return NextResponse.json(view(after, viewer.role));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
