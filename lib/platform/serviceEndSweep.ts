import { sequelize } from '../db';
import { addDays, istClock, istDate } from '../dailyReportTime';
import { sendServiceEndingEmail } from '../email/notifications';
import { SITE } from '../landingContent';
import { notifyUsers } from '../notificationStore';
import { runAsOrg, runUnscoped, tenantScopingMode } from '../tenant/context';
import { NANTA_ORG_ID } from '../tenant/organizations';
import { serviceNotice } from './notificationRules';
import { notifyPlatform } from './notifications';
import { listOrgAdmins } from './orgAdmins';
import { logPlatformAction } from './store';
import { readServiceNotice, serviceMessage, serviceState, type ServiceNotice, type ServiceOrg } from './serviceLifecycle';

// The daily reminder to the admins of an organization whose trial or
// subscription has ended (lib/platform/serviceLifecycle.ts): in the app and
// by email, once a day during the 7 days of grace, and once more when the
// service stops. It checks hourly; each day's reminder is claimed on the
// organization's row first, so a restart or a second server never sends it
// twice.

interface SweepRow extends ServiceOrg {
  name: string;
  profile: (ServiceOrg['profile'] & { contactEmail?: string }) | null;
  /** The latest due date of a subscription invoice still to be paid. */
  open_due: string | null;
}

export interface ServiceEndSweepResult {
  reminded: string[];
  stopped: string[];
}

/** Reminders go out from this time (IST), not in the middle of the night. */
const SEND_FROM = '09:00';

async function claim(org: SweepRow, notice: ServiceNotice, once: 'lastOn' | 'stoppedOn'): Promise<boolean> {
  const rows = (await runUnscoped(() =>
    sequelize.query(
      `UPDATE organizations SET profile = jsonb_set(COALESCE(profile, '{}'::jsonb), '{serviceNotice}', CAST(:notice AS jsonb), true)
        WHERE id = :id AND status = :status
          AND NOT (COALESCE(profile->'serviceNotice'->>'endsOn', '') = :endsOn AND COALESCE(profile->'serviceNotice'->>'${once}', '') = :day)
        RETURNING id`,
      { replacements: { id: org.id, status: org.status, notice: JSON.stringify(notice), endsOn: notice.endsOn, day: notice[once] ?? '' }, type: 'SELECT' }
    )
  )) as { id: string }[];
  return rows.length > 0;
}

async function tellAdmins(org: SweepRow, message: { title: string; body: string }): Promise<void> {
  const admins = (await listOrgAdmins(org.id)).filter((a) => a.status !== 'inactive');
  const emails = new Set(admins.map((a) => a.email.trim().toLowerCase()).filter(Boolean));
  if (!emails.size && org.profile?.contactEmail) emails.add(org.profile.contactEmail.trim().toLowerCase());
  await runAsOrg(org.id, async () => {
    await notifyUsers(admins.map((a) => a.username), { ...message, type: 'service_ending', entityType: 'service_ending', entityId: org.id });
    for (const email of emails) await sendServiceEndingEmail({ email, organizationName: org.name, ...message });
  });
}

export async function runServiceEndSweep(now: Date = new Date()): Promise<ServiceEndSweepResult> {
  const result: ServiceEndSweepResult = { reminded: [], stopped: [] };
  if (tenantScopingMode() === 'off' || istClock(now) < SEND_FROM) return result;
  const orgs = (await runUnscoped(() =>
    sequelize.query(
      `SELECT o.id, o.name, o.status, o.trial_ends_at, o.profile,
              (SELECT MAX(i.due_date)::text FROM platform_invoices i
                WHERE i.organization_id = o.id AND i.kind = 'subscription' AND i.status IN ('issued', 'partially_paid')) AS open_due
         FROM organizations o WHERE o.id <> :nanta AND o.status IN ('trial', 'active', 'past_due') ORDER BY o.created_at`,
      { replacements: { nanta: NANTA_ORG_ID }, type: 'SELECT' }
    )
  )) as SweepRow[];
  const today = istDate(now);

  for (const org of orgs) {
    try {
      const state = serviceState(org, now);
      if (!state.endsOn || !state.stopsOn) continue;

      if (state.phase === 'grace') {
        // Service never stops before an invoice we issued is due.
        const afterDue = org.open_due ? addDays(org.open_due, 1) : '';
        const stopsOn = afterDue > state.stopsOn ? afterDue : state.stopsOn;
        const notice: ServiceNotice = { endsOn: state.endsOn, stopsOn, lastOn: today };
        if (!(await claim(org, notice, 'lastOn'))) continue;
        const told = serviceState({ ...org, profile: { ...org.profile, serviceNotice: notice } }, now);
        const message = serviceMessage(told, SITE.email);
        if (message) await tellAdmins(org, message);
        // The admins are reminded every day; the Platform hears about it once, on the first.
        const news = readServiceNotice(org.profile?.serviceNotice)?.endsOn === state.endsOn ? null : serviceNotice(org, told);
        if (news) await notifyPlatform(news);
        result.reminded.push(org.id);
      } else if (state.phase === 'stopped') {
        const told = readServiceNotice(org.profile?.serviceNotice);
        if (!told || told.stoppedOn) continue;
        if (!(await claim(org, { ...told, stoppedOn: today }, 'stoppedOn'))) continue;
        await logPlatformAction({ actorId: null, actorEmail: 'system', organizationId: org.id, action: 'Service stopped', details: { kind: state.kind, endedOn: state.endsOn, stopsOn: state.stopsOn } });
        const message = serviceMessage(state, SITE.email);
        if (message) await tellAdmins(org, message);
        const news = serviceNotice(org, state);
        if (news) await notifyPlatform(news);
        result.stopped.push(org.id);
      }
    } catch (error) {
      console.error(`[service-end] failed for organization ${org.id}; continuing with the next.`, error);
    }
  }
  return result;
}

declare global {
  var __nantaServiceEndSweep: { timer: ReturnType<typeof setInterval> } | undefined;
}

const HOUR_MS = 60 * 60 * 1000;
const FIRST_DELAY_MS = 60 * 1000;

/**
 * On by default, except with APP_ENV=development: developers' machines share
 * a database, and a reminder there would start a real organization's 7 days.
 * SERVICE_END_SWEEP=on / off decides either way.
 */
export function serviceEndSweepEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const flag = (env.SERVICE_END_SWEEP || '').trim().toLowerCase();
  if (flag) return flag === 'on' || flag === 'true' || flag === '1';
  return (env.APP_ENV || '').trim().toLowerCase() !== 'development';
}

/** Checks a minute after start and then hourly. Once per process; only sets timers. */
export function startServiceEndSweep(): void {
  if (globalThis.__nantaServiceEndSweep || !serviceEndSweepEnabled()) return;
  const tick = () => {
    runServiceEndSweep()
      .then((r) => {
        if (r.reminded.length || r.stopped.length) console.info(`[service-end] reminded ${r.reminded.length}, stopped ${r.stopped.length} organization(s).`);
      })
      .catch((error) => console.error('[service-end] sweep failed; trying again in an hour.', error));
  };
  setTimeout(tick, FIRST_DELAY_MS).unref?.();
  const timer = setInterval(tick, HOUR_MS);
  timer.unref?.();
  globalThis.__nantaServiceEndSweep = { timer };
}
