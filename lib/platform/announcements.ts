import { sequelize } from '../db';
import { cached, invalidateCache } from '../memoCache';
import { runUnscoped } from '../tenant/context';
import {
  announcementState,
  announcementsForOrg,
  type AnnouncementInput,
  type AnnouncementRecord,
  type AnnouncementState,
  type OrgAnnouncement
} from './announcementRules';

// Platform announcements store (global table platform_announcements,
// migration 20261207140000). Raw SQL inside runUnscoped, like
// lib/platform/store.ts. Server only; the pure rules are in
// ./announcementRules.ts.

const CACHE_KEY = 'platform.announcements.live';
const CACHE_TTL_MS = 60_000;

async function select<T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: 'SELECT' }))) as T[];
}

async function exec(sql: string, replacements: Record<string, unknown> = {}): Promise<void> {
  await runUnscoped(() => sequelize.query(sql, { replacements }));
}

const COLUMNS = 'id, title, body, level, audience, audience_ids, starts_at, ends_at, active, created_by, created_at, updated_at';

// pg returns timestamptz as Date; everything downstream expects ISO strings.
function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

function normalize(row: AnnouncementRecord): AnnouncementRecord {
  return {
    ...row,
    audience_ids: Array.isArray(row.audience_ids) ? row.audience_ids : [],
    starts_at: iso(row.starts_at) ?? '',
    ends_at: iso(row.ends_at),
    created_at: iso(row.created_at) ?? '',
    updated_at: iso(row.updated_at) ?? ''
  };
}

export type AnnouncementWithState = AnnouncementRecord & { state: AnnouncementState };

/** Every announcement, newest first, each with its state as of now. */
export async function listAnnouncements(): Promise<AnnouncementWithState[]> {
  const rows = (await select<AnnouncementRecord>(`SELECT ${COLUMNS} FROM platform_announcements WHERE deleted_at IS NULL ORDER BY created_at DESC`)).map(normalize);
  const now = Date.now();
  return rows.map((r) => ({ ...r, state: announcementState(r, now) }));
}

export async function findAnnouncement(id: string): Promise<AnnouncementRecord | null> {
  const rows = await select<AnnouncementRecord>(`SELECT ${COLUMNS} FROM platform_announcements WHERE id = :id AND deleted_at IS NULL`, { id });
  return rows[0] ? normalize(rows[0]) : null;
}

function params(input: AnnouncementInput) {
  return {
    title: input.title,
    body: input.body,
    level: input.level,
    audience: input.audience,
    audienceIds: JSON.stringify(input.audienceIds),
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    active: input.active
  };
}

export async function createAnnouncement(input: AnnouncementInput, createdBy: string): Promise<string> {
  const rows = await select<{ id: string }>(
    `INSERT INTO platform_announcements (title, body, level, audience, audience_ids, starts_at, ends_at, active, created_by)
     VALUES (:title, :body, :level, :audience, CAST(:audienceIds AS jsonb), :startsAt, :endsAt, :active, :createdBy) RETURNING id`,
    { ...params(input), createdBy }
  );
  invalidateCache(CACHE_KEY);
  return rows[0].id;
}

export async function updateAnnouncement(id: string, input: AnnouncementInput): Promise<void> {
  await exec(
    `UPDATE platform_announcements SET title = :title, body = :body, level = :level, audience = :audience,
       audience_ids = CAST(:audienceIds AS jsonb), starts_at = :startsAt, ends_at = :endsAt, active = :active, updated_at = NOW()
     WHERE id = :id AND deleted_at IS NULL`,
    { ...params(input), id }
  );
  invalidateCache(CACHE_KEY);
}

export async function setAnnouncementActive(id: string, active: boolean): Promise<void> {
  await exec('UPDATE platform_announcements SET active = :active, updated_at = NOW() WHERE id = :id AND deleted_at IS NULL', { id, active });
  invalidateCache(CACHE_KEY);
}

export async function deleteAnnouncement(id: string): Promise<void> {
  await exec('UPDATE platform_announcements SET deleted_at = NOW(), active = false WHERE id = :id AND deleted_at IS NULL', { id });
  invalidateCache(CACHE_KEY);
}

/** Active rows whose window has not ended — the candidate set, shared by every org for ~60s. */
async function loadLiveCandidates(): Promise<AnnouncementRecord[]> {
  return runUnscoped(() =>
    cached(CACHE_KEY, CACHE_TTL_MS, () =>
      select<AnnouncementRecord>(
        `SELECT ${COLUMNS} FROM platform_announcements WHERE deleted_at IS NULL AND active = true AND (ends_at IS NULL OR ends_at > NOW()) ORDER BY starts_at DESC LIMIT 200`
      ).then((rows) => rows.map(normalize))
    )
  );
}

async function orgPlan(orgId: string): Promise<string | null> {
  const rows = await select<{ plan: string | null }>("SELECT profile->>'plan' AS plan FROM organizations WHERE id = :orgId", { orgId });
  return rows[0]?.plan ?? null;
}

/** What the organization app's banner shows for `orgId` right now. */
export async function announcementsForOrganization(orgId: string): Promise<OrgAnnouncement[]> {
  const [list, plan] = await Promise.all([loadLiveCandidates(), orgPlan(orgId)]);
  return announcementsForOrg(list, { id: orgId, plan }, Date.now());
}
