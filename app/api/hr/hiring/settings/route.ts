import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden, jsonBody } from '@/lib/hiring/route';
import { getHiringSettings, updateHiringSettings, type HiringSettingsPatch } from '@/lib/hiring/settingsStore';
import { createProvider } from '@/lib/ai/registry';
import { getAiSettings } from '@/lib/ai/aiSettingsStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';

async function providerStatus() {
  const ai = await getAiSettings();
  return {
    aiEnabled: ai.enabled,
    configuredProvider: ai.provider,
    providers: (['anthropic', 'openai'] as const).map((name) => ({ name, hasKey: createProvider(name).available() }))
  };
}

export async function GET(request: NextRequest) {
  return hiringRoute(request, async ({ access }) => {
    if (!access.canConfigure) return forbidden();
    return NextResponse.json({ settings: await getHiringSettings(), ai: await providerStatus(), canApproveAiProviders: access.canApproveAiProviders });
  });
}

export async function PATCH(request: NextRequest) {
  return hiringRoute(request, async ({ access, viewer }) => {
    if (!access.canConfigure) return forbidden();
    const body = (await jsonBody(request)) as HiringSettingsPatch;
    // Which AI provider may receive candidates' CVs is an admin decision.
    if (body.aiApprovedProviders !== undefined && !access.canApproveAiProviders) return forbidden('Only an admin can approve AI providers for candidate data.');
    const before = await getHiringSettings();
    const settings = await updateHiringSettings(body, viewer.userId);
    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'hiring_settings',
      entityId: viewer.userId,
      action: 'Hiring settings updated',
      previousStatus: `strong ${before.thresholds.strong} / potential ${before.thresholds.potential} / AI ${before.aiApprovedProviders.join(',') || 'none'}`,
      newStatus: `strong ${settings.thresholds.strong} / potential ${settings.thresholds.potential} / AI ${settings.aiApprovedProviders.join(',') || 'none'}`,
      ip: getClientIp(request)
    });
    return NextResponse.json({ settings, ai: await providerStatus(), canApproveAiProviders: access.canApproveAiProviders });
  });
}
