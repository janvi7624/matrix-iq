import { sequelize } from '../db';
import { isEmailConfigured } from '../email/emailService';
import { storageBackend } from '../fileStorage';
import { obedienSecretKey } from '../obedien/config';
import { runUnscoped, tenantScopingMode } from '../tenant/context';
import {
  classifyEnvironment,
  classifyFailureCount,
  classifyJobRun,
  DAILY_JOB_MAX_AGE_MS,
  formatBytes,
  MONTHLY_JOB_MAX_AGE_MS,
  worstStatus,
  type HealthItem,
  type HealthSection,
  type HealthStatus
} from './healthRules';

// System health for /platform/health and GET /api/platform/health. Every
// reading is independent: one that fails (missing table, timeout) becomes a
// red item with the error, never a failed page. Reads across organizations,
// so everything runs inside runUnscoped. Server only.

export interface HealthReport {
  checkedAt: string;
  overall: HealthStatus;
  sections: HealthSection[];
}

async function select<T>(sql: string, replacements: Record<string, unknown> = {}): Promise<T[]> {
  return (await runUnscoped(() => sequelize.query(sql, { replacements, type: 'SELECT' }))) as T[];
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 200);
}

async function reading(key: string, label: string, read: () => Promise<{ status: HealthStatus; detail: string }>): Promise<HealthItem> {
  try {
    return { key, label, ...(await read()) };
  } catch (error) {
    return { key, label, status: 'error', detail: `Could not check — ${errorText(error)}` };
  }
}

async function databaseSection(): Promise<HealthSection> {
  const items = await Promise.all([
    reading('dbConnection', 'Connection', async () => {
      const started = Date.now();
      await select('SELECT 1 AS ok');
      const ms = Date.now() - started;
      return { status: ms > 1000 ? 'warn' : 'ok', detail: `Responding (${ms} ms)` };
    }),
    reading('dbSize', 'Database size', async () => {
      const rows = await select<{ bytes: string }>('SELECT pg_database_size(current_database())::bigint AS bytes');
      return { status: 'ok', detail: formatBytes(Number(rows[0]?.bytes ?? NaN)) };
    }),
    reading('dbMigration', 'Latest migration', async () => {
      const rows = await select<{ name: string }>('SELECT name FROM "SequelizeMeta" ORDER BY name DESC LIMIT 1');
      return rows[0] ? { status: 'ok', detail: rows[0].name } : { status: 'warn', detail: 'No migrations recorded' };
    })
  ]);
  return { title: 'Database', items };
}

async function jobsSection(now: number): Promise<HealthSection> {
  const items = await Promise.all([
    reading('jobDailySweep', 'Daily report sweep', async () => {
      const rows = await select<{ at: Date; status: string; error: string | null }>(
        'SELECT started_at AS at, status, error FROM daily_report_scheduler_runs WHERE dry_run = false ORDER BY started_at DESC LIMIT 1'
      );
      return classifyJobRun(rows[0], DAILY_JOB_MAX_AGE_MS, now);
    }),
    reading('jobMonthlySummary', 'Daily report monthly summaries', async () => {
      const rows = await select<{ at: Date }>('SELECT sent_at AS at FROM monthly_summary_runs ORDER BY sent_at DESC LIMIT 1');
      return classifyJobRun(rows[0], MONTHLY_JOB_MAX_AGE_MS, now);
    }),
    reading('jobBackOfficeSummary', 'Back Office monthly summary', async () => {
      const rows = await select<{ at: Date }>('SELECT sent_at AS at FROM back_office_monthly_summary_runs ORDER BY sent_at DESC LIMIT 1');
      return classifyJobRun(rows[0], MONTHLY_JOB_MAX_AGE_MS, now);
    })
  ]);
  return { title: 'Background jobs', items };
}

async function problemsSection(): Promise<HealthSection> {
  const items = await Promise.all([
    reading('metaWebhookFailures', 'Meta lead webhook failures (7 days)', async () => {
      const rows = await select<{ failed: number; last_error: string | null }>(
        `SELECT COUNT(*)::int AS failed,
           (SELECT last_error FROM meta_webhook_events WHERE status = 'failed' ORDER BY created_at DESC LIMIT 1) AS last_error
         FROM meta_webhook_events WHERE status = 'failed' AND created_at > NOW() - INTERVAL '7 days'`
      );
      const failed = rows[0]?.failed ?? 0;
      const last = (rows[0]?.last_error || '').trim();
      return { status: classifyFailureCount(failed, 10), detail: failed ? `${failed} failed${last ? ` — latest: ${last.slice(0, 160)}` : ''}` : 'None' };
    }),
    reading('platformLoginFailures', 'Failed platform sign-ins (24 h)', async () => {
      const rows = await select<{ failed: number }>(
        `SELECT COUNT(*)::int AS failed FROM platform_audit_logs
         WHERE action IN ('Platform login failed', 'Platform two-factor failed') AND at > NOW() - INTERVAL '24 hours'`
      );
      const failed = rows[0]?.failed ?? 0;
      return { status: classifyFailureCount(failed, 20), detail: failed ? `${failed} failed attempt${failed === 1 ? '' : 's'}` : 'None' };
    }),
    // Only with Obedien set up (docs/obedien.md).
    ...(obedienSecretKey()
      ? [
          reading('consentReports', 'Consent reports refused by Obedien', async () => {
            const rows = await select<{ failed: number; waiting: number; last_error: string | null }>(
              `SELECT COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
                 COUNT(*) FILTER (WHERE status = 'pending' AND last_error <> '')::int AS waiting,
                 (SELECT last_error FROM consent_outbox WHERE last_error <> '' ORDER BY created_at DESC LIMIT 1) AS last_error
               FROM consent_outbox`
            );
            const { failed = 0, waiting = 0, last_error: last } = rows[0] ?? {};
            const status: HealthStatus = failed ? classifyFailureCount(failed, 10) : waiting ? 'warn' : 'ok';
            return { status, detail: failed || waiting ? `${failed} refused, ${waiting} waiting to retry${last ? ` — latest: ${last}` : ''}` : 'None' };
          })
        ]
      : [])
  ]);
  return { title: 'Recent problems', items };
}

export async function getHealthReport(): Promise<HealthReport> {
  const now = Date.now();
  const environment: HealthSection = {
    title: 'Environment',
    items: classifyEnvironment({
      emailConfigured: isEmailConfigured(),
      storageBackend: storageBackend(),
      tenantScoping: tenantScopingMode(),
      platformBaseDomain: process.env.PLATFORM_BASE_DOMAIN,
      appUrl: process.env.APP_URL
    })
  };
  const [database, jobs, problems] = await Promise.all([databaseSection(), jobsSection(now), problemsSection()]);
  const sections = [environment, database, jobs, problems];
  return {
    checkedAt: new Date(now).toISOString(),
    overall: worstStatus(sections.flatMap((s) => s.items.map((i) => i.status))),
    sections
  };
}
