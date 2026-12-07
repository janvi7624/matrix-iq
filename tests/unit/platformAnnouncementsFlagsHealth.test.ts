import { describe, expect, it } from 'vitest';
import {
  announcementState,
  announcementsForOrg,
  isInWindow,
  targetsOrg,
  validateAnnouncementInput,
  type AnnouncementRecord
} from '../../lib/platform/announcementRules';
import { normalizeOverrides, parseOverride, resolveFlag, validateFlagKey, withOverride } from '../../lib/platform/featureFlagRules';
import {
  classifyEnvironment,
  classifyFailureCount,
  classifyJobRun,
  DAILY_JOB_MAX_AGE_MS,
  formatBytes,
  MONTHLY_JOB_MAX_AGE_MS,
  worstStatus
} from '../../lib/platform/healthRules';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (t: number) => new Date(t).toISOString();

function ann(over: Partial<AnnouncementRecord> = {}): AnnouncementRecord {
  return {
    id: 'a1',
    title: 'Maintenance',
    body: '',
    level: 'info',
    audience: 'all',
    audience_ids: [],
    starts_at: iso(NOW - HOUR),
    ends_at: null,
    active: true,
    created_by: 'ops@example.com',
    created_at: iso(NOW - DAY),
    updated_at: iso(NOW - DAY),
    ...over
  };
}

const ORG_A = '11111111-1111-1111-1111-111111111111';
const ORG_B = '22222222-2222-2222-2222-222222222222';

describe('announcement time window', () => {
  it('is open from starts_at until ends_at (exclusive), forever when ends_at is null', () => {
    expect(isInWindow({ starts_at: iso(NOW), ends_at: null }, NOW)).toBe(true);
    expect(isInWindow({ starts_at: iso(NOW + 1), ends_at: null }, NOW)).toBe(false);
    expect(isInWindow({ starts_at: iso(NOW - HOUR), ends_at: iso(NOW + HOUR) }, NOW)).toBe(true);
    expect(isInWindow({ starts_at: iso(NOW - HOUR), ends_at: iso(NOW) }, NOW)).toBe(false);
    expect(isInWindow({ starts_at: 'not a date', ends_at: null }, NOW)).toBe(false);
  });

  it('labels state', () => {
    expect(announcementState(ann(), NOW)).toBe('live');
    expect(announcementState(ann({ active: false }), NOW)).toBe('inactive');
    expect(announcementState(ann({ starts_at: iso(NOW + DAY) }), NOW)).toBe('scheduled');
    expect(announcementState(ann({ starts_at: iso(NOW - DAY), ends_at: iso(NOW - HOUR) }), NOW)).toBe('ended');
  });
});

describe('announcement audience targeting', () => {
  it('all reaches everyone', () => {
    expect(targetsOrg({ audience: 'all', audience_ids: [] }, { id: ORG_A })).toBe(true);
  });

  it('organizations reaches only listed ids', () => {
    const a = { audience: 'organizations', audience_ids: [ORG_A] };
    expect(targetsOrg(a, { id: ORG_A })).toBe(true);
    expect(targetsOrg(a, { id: ORG_B })).toBe(false);
  });

  it('plans match the org plan case-insensitively; no plan never matches', () => {
    const a = { audience: 'plans', audience_ids: ['growth', 'business'] };
    expect(targetsOrg(a, { id: ORG_A, plan: 'Growth' })).toBe(true);
    expect(targetsOrg(a, { id: ORG_A, plan: 'starter' })).toBe(false);
    expect(targetsOrg(a, { id: ORG_A, plan: null })).toBe(false);
    expect(targetsOrg(a, { id: ORG_A })).toBe(false);
  });

  it('unknown audience or malformed ids reach nobody', () => {
    expect(targetsOrg({ audience: 'everyone', audience_ids: [] }, { id: ORG_A })).toBe(false);
    expect(targetsOrg({ audience: 'organizations', audience_ids: 'oops' }, { id: ORG_A })).toBe(false);
  });

  it('announcementsForOrg filters active + window + target and sorts critical first', () => {
    const list = [
      ann({ id: 'info', level: 'info' }),
      ann({ id: 'crit', level: 'critical' }),
      ann({ id: 'off', active: false }),
      ann({ id: 'future', starts_at: iso(NOW + HOUR) }),
      ann({ id: 'other', audience: 'organizations', audience_ids: [ORG_B] }),
      ann({ id: 'plan', level: 'warning', audience: 'plans', audience_ids: ['growth'] })
    ];
    const out = announcementsForOrg(list, { id: ORG_A, plan: 'growth' }, NOW);
    expect(out.map((a) => a.id)).toEqual(['crit', 'plan', 'info']);
    expect(Object.keys(out[0]).sort()).toEqual(['body', 'ends_at', 'id', 'level', 'starts_at', 'title']);
  });
});

describe('announcement validation', () => {
  const plans = ['starter', 'growth'];
  it('accepts a minimal body and defaults start to now', () => {
    const r = validateAnnouncementInput({ title: '  Hello ' }, NOW, plans);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.title).toBe('Hello');
      expect(r.value.startsAt).toBe(iso(NOW));
      expect(r.value.endsAt).toBeNull();
      expect(r.value.audience).toBe('all');
      expect(r.value.active).toBe(true);
    }
  });

  it('rejects bad input', () => {
    expect(validateAnnouncementInput(null, NOW, plans).ok).toBe(false);
    expect(validateAnnouncementInput({ title: '' }, NOW, plans).ok).toBe(false);
    expect(validateAnnouncementInput({ title: 'x', level: 'urgent' }, NOW, plans).ok).toBe(false);
    expect(validateAnnouncementInput({ title: 'x', audience: 'plans', audienceIds: [] }, NOW, plans).ok).toBe(false);
    expect(validateAnnouncementInput({ title: 'x', audience: 'plans', audienceIds: ['gold'] }, NOW, plans).ok).toBe(false);
    expect(validateAnnouncementInput({ title: 'x', startsAt: iso(NOW), endsAt: iso(NOW - 1) }, NOW, plans).ok).toBe(false);
    expect(validateAnnouncementInput({ title: 'x', endsAt: 'tomorrow-ish' }, NOW, plans).ok).toBe(false);
  });

  it('normalises plan ids and drops ids for audience all', () => {
    const r = validateAnnouncementInput({ title: 'x', audience: 'plans', audienceIds: ['Growth', 'growth', ' starter '] }, NOW, plans);
    expect(r.ok && r.value.audienceIds).toEqual(['growth', 'starter']);
    const all = validateAnnouncementInput({ title: 'x', audience: 'all', audienceIds: [ORG_A] }, NOW, plans);
    expect(all.ok && all.value.audienceIds).toEqual([]);
  });
});

describe('feature flag resolution', () => {
  const flag = { enabled_default: false, org_overrides: { [ORG_A]: true } };

  it('an org override wins, otherwise the default; unknown flags are off', () => {
    expect(resolveFlag(flag, ORG_A)).toBe(true);
    expect(resolveFlag(flag, ORG_B)).toBe(false);
    expect(resolveFlag({ enabled_default: true, org_overrides: { [ORG_B]: false } }, ORG_B)).toBe(false);
    expect(resolveFlag({ enabled_default: true, org_overrides: {} }, ORG_B)).toBe(true);
    expect(resolveFlag({ enabled_default: true, org_overrides: {} }, null)).toBe(true);
    expect(resolveFlag(undefined, ORG_A)).toBe(false);
    expect(resolveFlag(null, ORG_A)).toBe(false);
  });

  it('ignores non-boolean override values and inherited keys', () => {
    expect(resolveFlag({ enabled_default: false, org_overrides: { [ORG_A]: 'yes' } }, ORG_A)).toBe(false);
    expect(resolveFlag({ enabled_default: false, org_overrides: {} }, 'toString')).toBe(false);
    expect(normalizeOverrides({ a: true, b: 'x', c: false })).toEqual({ a: true, c: false });
    expect(normalizeOverrides([true])).toEqual({});
  });

  it('withOverride sets and clears without mutating', () => {
    const base = { [ORG_A]: true };
    expect(withOverride(base, ORG_B, false)).toEqual({ [ORG_A]: true, [ORG_B]: false });
    expect(withOverride(base, ORG_A, null)).toEqual({});
    expect(base).toEqual({ [ORG_A]: true });
  });

  it('parses override values', () => {
    expect(parseOverride('on')).toBe(true);
    expect(parseOverride(false)).toBe(false);
    expect(parseOverride('inherit')).toBeNull();
    expect(parseOverride(null)).toBeNull();
    expect(parseOverride('maybe')).toBeUndefined();
  });

  it('validates keys', () => {
    expect(validateFlagKey('reports.new_export-v2')).toEqual({ ok: true, key: 'reports.new_export-v2' });
    expect(validateFlagKey('Reports').ok).toBe(false);
    expect(validateFlagKey('has space').ok).toBe(false);
    expect(validateFlagKey('').ok).toBe(false);
    expect(validateFlagKey('a'.repeat(81)).ok).toBe(false);
  });
});

describe('health classification', () => {
  it('classifies job runs', () => {
    expect(classifyJobRun(null, DAILY_JOB_MAX_AGE_MS, NOW).status).toBe('warn');
    expect(classifyJobRun({ at: iso(NOW - HOUR), status: 'ok' }, DAILY_JOB_MAX_AGE_MS, NOW).status).toBe('ok');
    expect(classifyJobRun({ at: new Date(NOW - HOUR), status: 'skipped' }, DAILY_JOB_MAX_AGE_MS, NOW).status).toBe('ok');
    expect(classifyJobRun({ at: iso(NOW - HOUR), status: 'failed', error: 'boom' }, DAILY_JOB_MAX_AGE_MS, NOW)).toMatchObject({ status: 'error' });
    expect(classifyJobRun({ at: iso(NOW - HOUR), status: 'partial' }, DAILY_JOB_MAX_AGE_MS, NOW).status).toBe('warn');
    expect(classifyJobRun({ at: iso(NOW - 3 * DAY), status: 'ok' }, DAILY_JOB_MAX_AGE_MS, NOW).status).toBe('warn');
    expect(classifyJobRun({ at: iso(NOW - 3 * HOUR), status: 'running' }, DAILY_JOB_MAX_AGE_MS, NOW).detail).toMatch(/stuck/);
    expect(classifyJobRun({ at: iso(NOW - 10 * DAY) }, MONTHLY_JOB_MAX_AGE_MS, NOW).status).toBe('ok');
    expect(classifyJobRun({ at: iso(NOW - 40 * DAY) }, MONTHLY_JOB_MAX_AGE_MS, NOW).status).toBe('warn');
  });

  it('classifies failure counts and takes the worst status', () => {
    expect(classifyFailureCount(0, 10)).toBe('ok');
    expect(classifyFailureCount(3, 10)).toBe('warn');
    expect(classifyFailureCount(10, 10)).toBe('error');
    expect(worstStatus([])).toBe('ok');
    expect(worstStatus(['ok', 'warn', 'ok'])).toBe('warn');
    expect(worstStatus(['warn', 'error', 'ok'])).toBe('error');
  });

  it('classifies the environment', () => {
    const good = classifyEnvironment({ emailConfigured: true, storageBackend: 's3', tenantScoping: 'enforce', platformBaseDomain: 'matrixiq.in', appUrl: 'https://x' });
    expect(good.every((i) => i.status === 'ok')).toBe(true);
    const bad = Object.fromEntries(
      classifyEnvironment({ emailConfigured: false, storageBackend: 'database', tenantScoping: 'off', platformBaseDomain: undefined, appUrl: ' ' }).map((i) => [i.key, i.status])
    );
    expect(bad).toEqual({ email: 'error', storage: 'ok', tenantScoping: 'warn', platformBaseDomain: 'warn', appUrl: 'warn' });
  });

  it('formats bytes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(NaN)).toBe('—');
  });
});
