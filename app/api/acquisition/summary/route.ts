import { NextRequest, NextResponse } from 'next/server';
import { triggerAcquisitionSweep } from '@/lib/acquisition/autonomous';
import { apiErrorResponse } from '@/lib/apiError';
import { acquisitionContext } from '@/lib/acquisition/context';
import { isModuleAccessAllowed } from '@/lib/moduleConfigStore';
import { acquisitionPermissions } from '@/lib/acquisition/access';
import { deny } from '@/lib/acquisition/http';
import { recentActivity, summary } from '@/lib/acquisition/store';
import { getAiSettings } from '@/lib/ai/aiSettingsStore';

export const dynamic = 'force-dynamic';

// GET /api/acquisition/summary — dashboard counts, this month's AI spend for
// acquisition purposes, recent activity, and the viewer's permissions (a
// display hint only; every action route checks its own).
export async function GET(request: NextRequest) {
  const gate = await acquisitionContext(request, 'view');
  if (!gate.ok) return deny(gate.status, gate.error);
  try {
    const { org, viewer } = gate.ctx;
    const [s, activity, ai] = await Promise.all([summary(org), recentActivity(org, null, 15), getAiSettings()]);
    // usdToInrRate: AI costs are recorded in USD per call; the UI shows ₹
    // using the rate from AI Settings (same as the AI run log).
    triggerAcquisitionSweep(org);
    return NextResponse.json({ summary: s, activity, usdToInrRate: ai.usdToInrRate, permissions: { ...acquisitionPermissions(viewer.role), clientMaster: await isModuleAccessAllowed('client-master', viewer) }, viewer: { userId: viewer.userId, name: viewer.name } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
