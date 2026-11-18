import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { getClientIp } from '@/lib/requestIp';
import { logAudit } from '@/lib/auditLogStore';
import { canAdministerAi } from '@/lib/ai/aiAccess';
import { listAllScoreRules, upsertScoreRule, validateScoreRule, type ScoreRuleInput } from '@/lib/ai/scoreRuleStore';

// /api/admin/ai/score-rules — change A. Strict role list, same reasoning as
// the settings route: a scoring weight is a commercial decision about which
// leads get chased first, not a department-level preference.

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canAdministerAi(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  try {
    return NextResponse.json(await listAllScoreRules());
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PUT(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canAdministerAi(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  try {
    const input = body as ScoreRuleInput;
    // Rejected, not coerced: a rule silently saved with weight 0 or an
    // operator nobody meant is a scoring change that looks like a save.
    const check = validateScoreRule(input);
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 });

    await upsertScoreRule(input, viewer.userId);
    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'department',
      entityId: `ai-score-rule:${input.key}`,
      action: 'AI score rule saved',
      previousStatus: '',
      newStatus: input.status ?? 'active',
      remarks: `${input.signal} ${input.operator} weight ${input.weight}`,
      ip: getClientIp(request)
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
