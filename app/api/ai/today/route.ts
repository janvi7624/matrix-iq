import { NextRequest, NextResponse } from 'next/server';
import { Op } from 'sequelize';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { db } from '@/lib/db';
import { leadStore } from '@/lib/leadStore';
import { canAssignLeads } from '@/lib/permissions';
import { triggerDailyAiBrief } from '@/lib/ai/dailyBrief';

// GET /api/ai/today — the viewer's hot/warm leads to call today, best first,
// with the AI's next step. Only leads the viewer can already see; leads that
// became projects are left out.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Fallback trigger for the 9 AM reminder when no cron is set up.
  triggerDailyAiBrief();

  try {
    const rows = await db.LeadAiAssessment.findAll({
      where: { is_current: true, score_band: { [Op.in]: ['hot', 'warm'] } } as never,
      attributes: ['lead_id', 'score_band', 'score_value', 'next_best_action', 'summary', 'created_at', 'reply_outcome_at'],
      order: [['score_value', 'DESC']]
    });
    const leaderboard = await weeklyLeaderboard(viewer.userId);
    if (!rows.length) return NextResponse.json({ items: [], leaderboard, stale: [] });

    const visible = new Map((await leadStore.list(viewer.username, viewer.isPrivileged)).map((l) => [l.id, l]));
    const items = rows
      .map((r) => r.get({ plain: true }) as Plain)
      .filter((a) => visible.has(a.lead_id) && !visible.get(a.lead_id)!.project_id)
      .sort((x, y) => Number(isOverdue(visible.get(y.lead_id)!.callback_at)) - Number(isOverdue(visible.get(x.lead_id)!.callback_at)))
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
          overdue: isOverdue(l.callback_at),
          repliedToday: Boolean(a.reply_outcome_at) && new Date(a.reply_outcome_at!).toISOString().slice(0, 10) >= new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
          analyzedAt: a.created_at
        };
      });
    // Manager view: HOT leads nobody has touched (no call, no reply sent) for
    // 2+ days since the AI scored them. Only for people who assign leads.
    let stale: { leadId: string; name: string; owner: string; days: number; mobile: string }[] = [];
    if (await canAssignLeads(viewer)) {
      const cutoff = Date.now() - 2 * 86_400_000;
      stale = rows
        .map((r) => r.get({ plain: true }) as Plain)
        .filter((a) => a.score_band === 'hot' && visible.has(a.lead_id) && !visible.get(a.lead_id)!.project_id)
        .filter((a) => {
          const scored = new Date(a.created_at).getTime();
          const l = visible.get(a.lead_id)!;
          const touched = Math.max(l.called_at ? new Date(l.called_at).getTime() : 0, a.reply_outcome_at ? new Date(a.reply_outcome_at).getTime() : 0);
          return scored < cutoff && touched < scored;
        })
        .slice(0, 10)
        .map((a) => {
          const l = visible.get(a.lead_id)!;
          return {
            leadId: l.id,
            name: l.name || l.company || 'Lead',
            owner: l.assigned_to_name || l.assigned_to || l.created_by || 'Unassigned',
            days: Math.floor((Date.now() - new Date(a.created_at).getTime()) / 86_400_000),
            mobile: l.mobile
          };
        });
    }
    return NextResponse.json({ items, leaderboard, stale });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

function todayIst(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

/** A callback date that is today or already past. */
function isOverdue(callbackAt: string | undefined | null): boolean {
  return Boolean(callbackAt) && String(callbackAt).slice(0, 10) <= todayIst();
}

/** Successful AI analyses per person since Monday (IST), top 5, plus the viewer's own count. */
async function weeklyLeaderboard(viewerUserId: string) {
  const now = new Date(Date.now() + 330 * 60_000);
  const daysSinceMonday = (now.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysSinceMonday) - 330 * 60_000);
  const runs = await db.AiRun.findAll({
    where: { status: 'ok', created_at: { [Op.gte]: monday }, triggered_by_id: { [Op.ne]: null } } as never,
    attributes: ['triggered_by_id']
  });
  const counts = new Map<string, number>();
  for (const r of runs) {
    const id = r.get('triggered_by_id') as string;
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const users = top.length
    ? await db.User.findAll({ where: { id: { [Op.in]: top.map(([id]) => id) } } as never, attributes: ['id', 'name', 'username'] })
    : [];
  const nameOf = new Map(users.map((u) => [u.get('id') as string, (u.get('name') as string) || (u.get('username') as string)]));
  return {
    top: top.map(([id, count]) => ({ name: nameOf.get(id) || 'Someone', count, isMe: id === viewerUserId })),
    mine: counts.get(viewerUserId) || 0
  };
}

type Plain = { lead_id: string; score_band: string; score_value: number; next_best_action: string; summary: string; created_at: Date; reply_outcome_at: Date | null };
