import { sequelize } from '../db';
import { isEmailConfigured, isEmailSuppressed, sendEmail } from '../email/emailService';
import { renderPlatformNotificationEmail } from '../email/templates/platformNotification';
import { runUnscoped } from '../tenant/context';
import {
  MAX_NOTIFICATION_EMAILS,
  NotificationInputError,
  type NotificationEmail,
  type NotificationKind,
  type PlatformNotice,
  type PlatformNotification
} from './notificationRules';
import { listTeam } from './team';

// Platform notifications: saved once for the whole team (each person has their
// own read marks) and emailed to every address on Platform → Notifications →
// Emails (migration 20270114100000). Those addresses are only a mailing list:
// nothing here, or in sign-in, reads them as a Platform account. Server only.

type Row = Record<string, unknown>;

async function select<T = Row>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> {
  return ((await runUnscoped(() => sequelize.query(sql, { replacements, type: 'SELECT' }))) as T[]) ?? [];
}

const why = (error: unknown) => (error instanceof Error ? error.message : error);

/* --------------------------------- telling --------------------------------- */

/**
 * Tells the Platform. Never throws: what happened is already saved, and a
 * failed notification must not turn it into an error for the customer. Emails
 * go out in the background; `alreadyEmailed` got a mail about this elsewhere.
 */
export async function notifyPlatform(notice: PlatformNotice, alreadyEmailed: string[] = []): Promise<void> {
  try {
    await select(
      `INSERT INTO platform_notifications (kind, title, body, link, organization_id)
       VALUES (:kind, :title, :body, :link, :organizationId) RETURNING id`,
      { kind: notice.kind, title: notice.title.slice(0, 300), body: notice.body.slice(0, 2000), link: notice.link.slice(0, 300), organizationId: notice.organizationId }
    );
  } catch (error) {
    console.error('[platform-notify] not saved:', why(error));
  }
  void emailNotice(notice, alreadyEmailed).catch((error) => console.error('[platform-notify] emails not sent:', why(error)));
}

/** One mail each, so nobody sees the other addresses and one bad address stops nobody else's. */
async function emailNotice(notice: PlatformNotice, alreadyEmailed: string[]): Promise<void> {
  const skip = new Set(alreadyEmailed.map((e) => e.toLowerCase()));
  const to = (await listNotificationEmails()).filter((r) => !skip.has(r.email));
  if (!to.length) return;
  const signIn = await signInEmails();
  for (const { email } of to) {
    try {
      await sendNotice(email, notice, signIn.has(email));
    } catch (error) {
      console.error(`[platform-notify] one email of "${notice.kind}" failed:`, why(error));
    }
  }
}

/** The people who can open a Platform page; only they get a link to it. */
async function signInEmails(): Promise<Set<string>> {
  const team = await listTeam().catch(() => []);
  return new Set(team.filter((m) => m.status === 'active').map((m) => m.email.toLowerCase()));
}

function sendNotice(email: string, notice: Pick<PlatformNotice, 'title' | 'body' | 'details' | 'link'>, canSignIn: boolean): Promise<void> {
  const base = (process.env.APP_URL || '').replace(/\/+$/, '');
  const mail = renderPlatformNotificationEmail({ title: notice.title, body: notice.body, details: notice.details, url: canSignIn && base ? `${base}${notice.link}` : undefined });
  // Unscoped: this mail is the Platform's own, not counted as an organization's usage.
  return runUnscoped(() => sendEmail({ to: email, ...mail }));
}

/* --------------------------------- reading --------------------------------- */

const PAGE = 50;

// What happened before a person joined the team is not "unread" for them.
const READ = `(n.created_at < u.created_at OR EXISTS (SELECT 1 FROM platform_notification_reads r WHERE r.notification_id = n.id AND r.user_id = u.id))`;

/** Newest first. `before`: the last id already shown. `next` is null on the last page. */
export async function listNotifications(userId: string, options: { before?: string | null; limit?: number } = {}): Promise<{ items: PlatformNotification[]; next: string | null }> {
  const limit = Math.min(Math.max(Math.trunc(options.limit || PAGE), 1), PAGE);
  const rows = await select(
    `SELECT n.id, n.kind, n.title, n.body, n.link, n.created_at, ${READ} AS read
       FROM platform_notifications n JOIN platform_users u ON u.id = :userId
      WHERE CAST(:before AS bigint) IS NULL OR n.id < CAST(:before AS bigint)
      ORDER BY n.id DESC LIMIT :limit`,
    { userId, before: options.before ?? null, limit: limit + 1 }
  );
  const items = rows.slice(0, limit).map((r) => ({
    id: String(r.id),
    kind: r.kind as NotificationKind,
    title: String(r.title),
    body: String(r.body ?? ''),
    link: String(r.link ?? ''),
    createdAt: new Date(r.created_at as string).toISOString(),
    read: r.read === true
  }));
  return { items, next: rows.length > limit ? items[items.length - 1].id : null };
}

/** 0 when the table is missing, so the panel works before the migration has run. */
export async function countUnreadNotifications(userId: string): Promise<number> {
  try {
    const [row] = await select<{ n: number }>(`SELECT COUNT(*)::int AS n FROM platform_notifications n JOIN platform_users u ON u.id = :userId WHERE NOT ${READ}`, { userId });
    return row?.n ?? 0;
  } catch {
    return 0;
  }
}

export async function markNotificationRead(userId: string, id: string): Promise<void> {
  await select(
    `INSERT INTO platform_notification_reads (notification_id, user_id)
     SELECT id, CAST(:userId AS uuid) FROM platform_notifications WHERE id = CAST(:id AS bigint)
     ON CONFLICT DO NOTHING RETURNING notification_id`,
    { userId, id }
  );
}

/** Everything up to `upTo`, the newest one on screen: one that arrived since stays unread. */
export async function markNotificationsRead(userId: string, upTo: string): Promise<void> {
  await select(
    `INSERT INTO platform_notification_reads (notification_id, user_id)
     SELECT n.id, u.id FROM platform_notifications n JOIN platform_users u ON u.id = :userId
      WHERE n.id <= CAST(:upTo AS bigint) AND NOT ${READ}
     ON CONFLICT DO NOTHING RETURNING notification_id`,
    { userId, upTo }
  );
}

/* ------------------------------ email addresses ----------------------------- */

const toEmail = (r: Row): NotificationEmail => ({
  id: String(r.id),
  email: String(r.email),
  name: String(r.name ?? ''),
  createdBy: String(r.created_by ?? ''),
  createdAt: new Date(r.created_at as string).toISOString()
});

export async function listNotificationEmails(): Promise<NotificationEmail[]> {
  return (await select('SELECT id, email, name, created_by, created_at FROM platform_notification_emails ORDER BY created_at, email')).map(toEmail);
}

export async function addNotificationEmail(input: { email: string; name: string }, by: string): Promise<NotificationEmail> {
  const [count] = await select<{ n: number }>('SELECT COUNT(*)::int AS n FROM platform_notification_emails');
  if ((count?.n ?? 0) >= MAX_NOTIFICATION_EMAILS) throw new NotificationInputError(`The list holds ${MAX_NOTIFICATION_EMAILS} addresses at most. Remove one first.`);
  const [row] = await select(
    `INSERT INTO platform_notification_emails (email, name, created_by) VALUES (:email, :name, :by)
     ON CONFLICT (email) DO NOTHING RETURNING id, email, name, created_by, created_at`,
    { ...input, by: by.slice(0, 255) }
  );
  if (!row) throw new NotificationInputError('That email is already on the list.');
  return toEmail(row);
}

/** The removed address, or null when it was not there. */
export async function removeNotificationEmail(id: string): Promise<string | null> {
  const [row] = await select<{ email: string }>('DELETE FROM platform_notification_emails WHERE id = :id RETURNING email', { id });
  return row?.email ?? null;
}

/** Why this server sends no mail, or null when it does. */
export function emailsOffReason(): string | null {
  if (isEmailSuppressed()) return 'This is a development server, so no emails are sent from it.';
  return isEmailConfigured() ? null : 'Email sending is not set up on this server yet, so no emails are sent.';
}

/** The address a sample went to, or null when the id is not on the list. Throws when it can't be sent. */
export async function sendTestNotification(id: string): Promise<string | null> {
  const to = (await listNotificationEmails()).find((r) => r.id === id);
  if (!to) return null;
  const off = emailsOffReason();
  if (off) throw new NotificationInputError(off);
  const canSignIn = (await signInEmails()).has(to.email);
  await sendNotice(to.email, { title: 'Test: MatrixIQ Platform notifications', body: 'This address is set up. New Platform notifications will arrive here.', link: '/platform/notifications' }, canSignIn);
  return to.email;
}
