// Platform announcements — the pure half (types, validation, targeting, time
// window). No imports with side effects: used by the server store
// (lib/platform/announcements.ts), the platform UI and unit tests alike.

export const ANNOUNCEMENT_LEVELS = ['info', 'warning', 'critical'] as const;
export type AnnouncementLevel = (typeof ANNOUNCEMENT_LEVELS)[number];

export const ANNOUNCEMENT_AUDIENCES = ['all', 'plans', 'organizations'] as const;
export type AnnouncementAudience = (typeof ANNOUNCEMENT_AUDIENCES)[number];

export type AnnouncementState = 'live' | 'scheduled' | 'ended' | 'inactive';

export interface AnnouncementRecord {
  id: string;
  title: string;
  body: string;
  level: AnnouncementLevel;
  audience: AnnouncementAudience;
  audience_ids: string[];
  starts_at: string;
  ends_at: string | null;
  active: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
}

/** What the organization app receives — no audience or authoring details. */
export interface OrgAnnouncement {
  id: string;
  title: string;
  body: string;
  level: AnnouncementLevel;
  starts_at: string;
  ends_at: string | null;
}

export interface AnnouncementInput {
  title: string;
  body: string;
  level: AnnouncementLevel;
  audience: AnnouncementAudience;
  audienceIds: string[];
  startsAt: string;
  endsAt: string | null;
  active: boolean;
}

export const TITLE_MAX = 200;
export const BODY_MAX = 5000;
const IDS_MAX = 500;

function toTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : null;
}

/** starts_at <= now < ends_at (an open end, or an unreadable one, never closes it). */
export function isInWindow(a: { starts_at: string; ends_at: string | null }, now: number): boolean {
  const start = toTime(a.starts_at);
  if (start === null || start > now) return false;
  const end = toTime(a.ends_at);
  return end === null || now < end;
}

/** Does this announcement's audience include the organization? Plans match case-insensitively. */
export function targetsOrg(
  a: { audience: string; audience_ids: unknown },
  org: { id: string; plan?: string | null }
): boolean {
  const ids = Array.isArray(a.audience_ids) ? a.audience_ids.filter((x): x is string => typeof x === 'string') : [];
  if (a.audience === 'all') return true;
  if (a.audience === 'organizations') return ids.includes(org.id);
  if (a.audience === 'plans') {
    const plan = (org.plan || '').trim().toLowerCase();
    return plan !== '' && ids.some((id) => id.trim().toLowerCase() === plan);
  }
  return false; // unknown audience: show to nobody
}

export function announcementState(a: { active: boolean; starts_at: string; ends_at: string | null }, now: number): AnnouncementState {
  if (!a.active) return 'inactive';
  if (isInWindow(a, now)) return 'live';
  const start = toTime(a.starts_at);
  return start !== null && start > now ? 'scheduled' : 'ended';
}

const LEVEL_RANK: Record<string, number> = { critical: 0, warning: 1, info: 2 };

/** The announcements one organization should see now: active, in window, targeted; most severe first, then newest. */
export function announcementsForOrg(list: AnnouncementRecord[], org: { id: string; plan?: string | null }, now: number): OrgAnnouncement[] {
  return list
    .filter((a) => a.active && isInWindow(a, now) && targetsOrg(a, org))
    .sort((x, y) => (LEVEL_RANK[x.level] ?? 9) - (LEVEL_RANK[y.level] ?? 9) || (toTime(y.starts_at) ?? 0) - (toTime(x.starts_at) ?? 0))
    .map((a) => ({ id: a.id, title: a.title, body: a.body, level: a.level, starts_at: a.starts_at, ends_at: a.ends_at }));
}

export type AnnouncementValidation = { ok: true; value: AnnouncementInput } | { ok: false; error: string };

/**
 * Validates a create/edit body. allowedPlanIds limits a 'plans' audience to
 * real plans. startsAt defaults to `now` when blank. Pure.
 */
export function validateAnnouncementInput(input: unknown, now: number, allowedPlanIds: readonly string[]): AnnouncementValidation {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  if (!src) return { ok: false, error: 'Send the announcement as an object.' };
  const title = typeof src.title === 'string' ? src.title.trim() : '';
  if (!title) return { ok: false, error: 'Title is required.' };
  if (title.length > TITLE_MAX) return { ok: false, error: `Title must be at most ${TITLE_MAX} characters.` };
  const body = typeof src.body === 'string' ? src.body.trim() : '';
  if (body.length > BODY_MAX) return { ok: false, error: `Message must be at most ${BODY_MAX} characters.` };
  const level = typeof src.level === 'string' ? src.level : 'info';
  if (!(ANNOUNCEMENT_LEVELS as readonly string[]).includes(level)) return { ok: false, error: 'Level must be info, warning or critical.' };
  const audience = typeof src.audience === 'string' ? src.audience : 'all';
  if (!(ANNOUNCEMENT_AUDIENCES as readonly string[]).includes(audience)) return { ok: false, error: 'Audience must be all or organizations.' };

  let audienceIds: string[] = [];
  if (audience !== 'all') {
    const raw = Array.isArray(src.audienceIds) ? src.audienceIds : [];
    audienceIds = [...new Set(raw.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean))];
    if (audienceIds.length === 0) return { ok: false, error: audience === 'plans' ? 'Pick at least one subscription.' : 'Pick at least one organization.' };
    if (audienceIds.length > IDS_MAX) return { ok: false, error: 'Too many targets.' };
    if (audience === 'plans') {
      audienceIds = [...new Set(audienceIds.map((x) => x.toLowerCase()))];
      const unknown = audienceIds.find((x) => !allowedPlanIds.includes(x));
      if (unknown) return { ok: false, error: `Unknown subscription: ${unknown}.` };
    }
  }

  const startRaw = typeof src.startsAt === 'string' ? src.startsAt.trim() : '';
  const start = startRaw ? toTime(startRaw) : now;
  if (start === null) return { ok: false, error: 'Start time is not a valid date.' };
  const endRaw = typeof src.endsAt === 'string' ? src.endsAt.trim() : '';
  const end = endRaw ? toTime(endRaw) : null;
  if (endRaw && end === null) return { ok: false, error: 'End time is not a valid date.' };
  if (end !== null && end <= start) return { ok: false, error: 'End time must be after the start time.' };

  return {
    ok: true,
    value: {
      title,
      body,
      level: level as AnnouncementLevel,
      audience: audience as AnnouncementAudience,
      audienceIds,
      startsAt: new Date(start).toISOString(),
      endsAt: end === null ? null : new Date(end).toISOString(),
      active: src.active === undefined ? true : src.active === true
    }
  };
}
