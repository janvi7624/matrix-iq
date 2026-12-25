import { NextRequest, NextResponse } from 'next/server';
import { Op } from 'sequelize';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { db } from '@/lib/db';
import { leadStore } from '@/lib/leadStore';

// GET /api/ai/today — the viewer's hot/warm leads to call today, best first,
// with the AI's next step. Only leads the viewer can already see; leads that
// became projects are left out.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const rows = await db.LeadAiAssessment.findAll({
      where: { is_current: true, score_band: { [Op.in]: ['hot', 'warm'] } } as never,
      attributes: ['lead_id', 'score_band', 'score_value', 'next_best_action', 'summary', 'created_at'],
      order: [['score_value', 'DESC']]
    });
    if (!rows.length) return NextResponse.json({ items: [] });

    const visible = new Map((await leadStore.list(viewer.username, viewer.isPrivileged)).map((l) => [l.id, l]));
    const items = rows
      .map((r) => r.get({ plain: true }) as { lead_id: string; score_band: string; score_value: number; next_best_action: string; summary: string; created_at: Date })
      .filter((a) => visible.has(a.lead_id) && !visible.get(a.lead_id)!.project_id)
      .slice(0, 10)
      .map((a) => {
        const l = visible.get(a.lead_id)!;
        return {
          leadId: l.id,
          name: l.name || l.company || 'Lead',
          company: l.company,
          mobile: l.mobile,
          band: a.score_band,
          score: a.score_value,
          nextAction: a.next_best_action,
          summary: a.summary,
          callbackAt: l.callback_at || '',
          analyzedAt: a.created_at
        };
      });
    return NextResponse.json({ items });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
