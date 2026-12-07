// System health — the pure half: how a reading becomes green / amber / red.
// Used by lib/platform/health.ts and unit tests.

export type HealthStatus = 'ok' | 'warn' | 'error';

export interface HealthItem {
  key: string;
  label: string;
  status: HealthStatus;
  /** One-line reading shown next to the pill. */
  detail: string;
}

export interface HealthSection {
  title: string;
  items: HealthItem[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** Daily jobs are flagged after 2 days without a run; monthly ones after a month and a few days. */
export const DAILY_JOB_MAX_AGE_MS = 2 * DAY_MS;
export const MONTHLY_JOB_MAX_AGE_MS = 35 * DAY_MS;
/** A run still "running" after this long has probably died. */
export const STUCK_RUN_MS = 2 * HOUR_MS;

const RANK: Record<HealthStatus, number> = { ok: 0, warn: 1, error: 2 };

export function worstStatus(statuses: HealthStatus[]): HealthStatus {
  return statuses.reduce<HealthStatus>((worst, s) => (RANK[s] > RANK[worst] ? s : worst), 'ok');
}

function toTime(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const t = value instanceof Date ? value.getTime() : new Date(String(value)).getTime();
  return Number.isFinite(t) ? t : null;
}

export function formatAge(ms: number): string {
  if (ms < 0) return 'just now';
  if (ms < HOUR_MS) return `${Math.max(1, Math.round(ms / 60_000))} min ago`;
  if (ms < DAY_MS) return `${Math.round(ms / HOUR_MS)} h ago`;
  return `${Math.round(ms / DAY_MS)} days ago`;
}

export interface JobRunReading {
  /** When the latest run happened (started_at / sent_at). */
  at: unknown;
  /** Job status column, when the table has one ('ok', 'failed', 'running' …). */
  status?: string | null;
  error?: string | null;
}

/**
 * Latest run of a background job → status.
 *   no run ever         → warn
 *   failed / error text → error
 *   running too long    → warn (stuck)
 *   partial             → warn
 *   older than maxAge   → warn (stale)
 *   otherwise           → ok
 */
export function classifyJobRun(run: JobRunReading | null | undefined, maxAgeMs: number, now: number): { status: HealthStatus; detail: string } {
  const at = run ? toTime(run.at) : null;
  if (!run || at === null) return { status: 'warn', detail: 'No run recorded yet' };
  const age = now - at;
  const when = formatAge(age);
  const status = (run.status || '').toLowerCase();
  const error = (run.error || '').trim();
  if (status === 'failed' || status === 'error') return { status: 'error', detail: `Failed ${when}${error ? ` — ${error.slice(0, 160)}` : ''}` };
  if (error && status !== 'ok' && status !== 'skipped') return { status: 'error', detail: `Error ${when} — ${error.slice(0, 160)}` };
  if (status === 'running' && age > STUCK_RUN_MS) return { status: 'warn', detail: `Still running since ${when} — may be stuck` };
  if (age > maxAgeMs) return { status: 'warn', detail: `Last run ${when} — overdue` };
  if (status === 'partial') return { status: 'warn', detail: `Partly succeeded ${when}` };
  return { status: 'ok', detail: `Last run ${when}${status ? ` (${status})` : ''}` };
}

/** Failed webhook events in the window: 0 ok, a few amber, many red. */
export function classifyFailureCount(count: number, redAt: number): HealthStatus {
  if (!Number.isFinite(count) || count <= 0) return 'ok';
  return count >= redAt ? 'error' : 'warn';
}

export interface EnvReading {
  emailConfigured: boolean;
  storageBackend: string;
  tenantScoping: string;
  platformBaseDomain: string | undefined;
  appUrl: string | undefined;
}

export function classifyEnvironment(env: EnvReading): HealthItem[] {
  const scoping = env.tenantScoping;
  return [
    {
      key: 'email',
      label: 'Email (SES)',
      status: env.emailConfigured ? 'ok' : 'error',
      detail: env.emailConfigured ? 'Configured' : 'Not configured — emails are skipped'
    },
    {
      key: 'storage',
      label: 'File storage',
      status: 'ok',
      detail: env.storageBackend === 's3' ? 'S3' : 'Database (file_objects)'
    },
    {
      key: 'tenantScoping',
      label: 'Tenant scoping',
      status: scoping === 'enforce' ? 'ok' : 'warn',
      detail: scoping === 'enforce' ? 'enforce' : scoping === 'observe' ? 'observe — unscoped queries are only logged' : 'off — queries are not filtered by organization'
    },
    {
      key: 'platformBaseDomain',
      label: 'PLATFORM_BASE_DOMAIN',
      status: env.platformBaseDomain?.trim() ? 'ok' : 'warn',
      detail: env.platformBaseDomain?.trim() || 'Not set — single-organization host mode'
    },
    {
      key: 'appUrl',
      label: 'APP_URL',
      status: env.appUrl?.trim() ? 'ok' : 'warn',
      detail: env.appUrl?.trim() || 'Not set — links in emails may be wrong'
    }
  ];
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
