import { Op } from 'sequelize';
import { db } from '../db';
import { notifyUsers } from '../notificationStore';

// 9 AM IST in-app reminder: "You have N hot leads today". One per person per
// day — the Notification row of this type IS the dedup marker.

const TYPE = 'ai_daily_brief';
const SEND_HOUR_IST = 9;

function istNow(now: Date) {
  return new Date(now.getTime() + 330 * 60_000);
}

/** Start of today in IST, as a real Date. */
function istStartOfDay(now: Date): Date {
  const ist = istNow(now);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000);
}

export async function sendDailyAiBrief(now: Date = new Date()): Promise<{ notified: number; skipped: string }> {
  if (istNow(now).getUTCHours() < SEND_HOUR_IST) return { notified: 0, skipped: 'before 9 AM IST' };

  const hot = await db.LeadAiAssessment.findAll({
    where: { is_current: true, score_band: { [Op.in]: ['hot', 'warm'] } } as never,
    attributes: ['lead_id', 'score_band']
  });
  if (!hot.length) return { notified: 0, skipped: 'no hot or warm leads' };
  const bandOf = new Map(hot.map((h) => [h.get('lead_id') as string, h.get('score_band') as string]));

  // A lead belongs to whoever it is assigned to, else whoever captured it.
  // Leads already turned into projects are done.
  const leads = await db.Lead.findAll({
    where: { id: { [Op.in]: [...bandOf.keys()] }, project_id: null } as never,
    attributes: ['id', 'assigned_to_id', 'created_by']
  });
  const perUser = new Map<string, { hot: number; warm: number; leadId: string }>();
  for (const l of leads) {
    const owner = (l.get('assigned_to_id') as string) || (l.get('created_by') as string);
    if (!owner) continue;
    const c = perUser.get(owner) || { hot: 0, warm: 0, leadId: l.get('id') as string };
    if (bandOf.get(l.get('id') as string) === 'hot') c.hot++; else c.warm++;
    perUser.set(owner, c);
  }
  if (!perUser.size) return { notified: 0, skipped: 'no owners' };

  const users = await db.User.findAll({
    where: { id: { [Op.in]: [...perUser.keys()] }, status: 'active' } as never,
    attributes: ['id', 'username']
  });
  const already = new Set(
    (await db.Notification.findAll({
      where: { type: TYPE, createdAt: { [Op.gte]: istStartOfDay(now) } } as never,
      attributes: ['userId']
    })).map((n) => n.get('userId') as string)
  );

  let notified = 0;
  for (const u of users) {
    const username = u.get('username') as string;
    if (already.has(u.get('id') as string)) continue;
    const c = perUser.get(u.get('id') as string)!;
    const parts = [c.hot ? `${c.hot} hot` : '', c.warm ? `${c.warm} warm` : ''].filter(Boolean).join(' and ');
    await notifyUsers([username], {
      title: `☀️ ${parts} lead${c.hot + c.warm === 1 ? '' : 's'} to call today`,
      body: 'Open the dashboard for Today’s calls — the AI has the next step for each.',
      type: TYPE,
      entityType: 'dashboard',
      // notifications.entityId is a uuid column: '' is refused, silently.
      entityId: c.leadId
    });
    notified++;
  }
  return { notified, skipped: '' };
}

// Same fallback the festival campaign uses: the first dashboard load after
// 9 AM sends it if no cron did. Throttled per server instance.
let lastTrigger = 0;
export function triggerDailyAiBrief(): void {
  if (Date.now() - lastTrigger < 10 * 60_000) return;
  lastTrigger = Date.now();
  sendDailyAiBrief().catch((e) => console.error('[ai-daily-brief]', e instanceof Error ? e.message : e));
}
