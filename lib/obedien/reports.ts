import type { Transaction } from 'sequelize';
import { sequelize } from '../db';
import { runAsOrg } from '../tenant/context';
import { acknowledgeToObedien, callObedien, canRetry } from './client';
import { OBEDIEN_ORG_ID, obedienPurpose, obedienSecretKey, type PurposeName } from './config';

// What MatrixIQ has to tell Obedien: a consent given on our own screen, an
// unsubscribe, or that we acted on a withdrawal.
//
// Each report is saved in consent_outbox first and sent right after, so an
// Obedien outage never holds up (or loses) what the person did here. The row's
// id is the Idempotency-Key, the same on every retry, so nothing is recorded
// twice. A delivered row is deleted — it holds an email address. A refused one
// stays as 'failed' and shows in Platform → System health.

type ReportKind = 'grant' | 'withdrawal' | 'acknowledgement';

interface ReportRow {
  id: string;
  kind: ReportKind;
  payload: Record<string, unknown>;
  attempts: number;
}

/** Saves a report. Pass a transaction to keep it with the change it reports. */
export async function queueReport(kind: ReportKind, payload: Record<string, unknown>, transaction?: Transaction): Promise<string> {
  const rows = (await runAsOrg(OBEDIEN_ORG_ID, () =>
    sequelize.query('INSERT INTO consent_outbox (organization_id, kind, payload) VALUES (:org, :kind, :payload::jsonb) RETURNING id', {
      replacements: { org: OBEDIEN_ORG_ID, kind, payload: JSON.stringify(payload) },
      type: 'SELECT',
      transaction
    })
  )) as { id: string }[];
  return rows[0].id;
}

function logFailure(what: string, error: unknown): void {
  console.error(`[obedien] ${what}:`, error instanceof Error ? error.message : error);
}

/** Sends one report now, without making the caller wait. */
export function sendReportSoon(id: string): void {
  void deliverReports([id]).catch((error) => logFailure('report not sent, it will be retried', error));
}

/**
 * Records a consent the person gave on a MatrixIQ screen: they ticked the box
 * themselves next to exactly this text. Never throws, and does nothing when
 * Obedien or the purpose is not set up.
 */
export async function recordConsentGiven(name: PurposeName, email: string, controlText: string): Promise<void> {
  const purpose = obedienPurpose(name);
  if (!purpose || !obedienSecretKey()) return;
  if (!purpose.version) {
    console.error(`[obedien] ${name} consent not recorded: OBEDIEN_${name.toUpperCase()}_PURPOSE needs the version, like "${purpose.key}:1".`);
    return;
  }
  try {
    sendReportSoon(
      await queueReport('grant', {
        principalEmail: email,
        purposeKey: purpose.key,
        purposeVersion: purpose.version,
        channel: 'WEB',
        evidence: { action: 'CHECKBOX_TICKED', controlText, preChecked: false, noticeLanguage: 'en' }
      })
    );
  } catch (error) {
    logFailure(`${name} consent not recorded`, error);
  }
}

/** Reports an unsubscribe as a withdrawal of the marketing consent. Never throws. */
export async function reportMarketingWithdrawal(email: string, orgId: string): Promise<void> {
  const purpose = obedienPurpose('marketing');
  if (orgId !== OBEDIEN_ORG_ID || !purpose || !obedienSecretKey()) return;
  try {
    sendReportSoon(await queueReport('withdrawal', { principalEmail: email, purposeKey: purpose.key, reason: 'Unsubscribed from a link in an email' }));
  } catch (error) {
    logFailure('unsubscribe not reported', error);
  }
}

const RETRY_MINUTES = [1, 5, 30, 120, 720];
/** With the 12-hour steps at the end, about a week. */
const MAX_ATTEMPTS = 18;
const NO_ID = '00000000-0000-0000-0000-000000000000';

/** Sends the given reports, or every one that is due. Safe to run twice at once: a row is claimed before it is sent. */
export async function deliverReports(ids?: string[]): Promise<{ sent: number; failed: number; waiting: number }> {
  return runAsOrg(OBEDIEN_ORG_ID, async () => {
    const result = { sent: 0, failed: 0, waiting: 0 };
    const rows = (await sequelize.query(
      `UPDATE consent_outbox SET attempts = attempts + 1, next_attempt_at = now() + interval '10 minutes'
        WHERE organization_id = :org AND id IN (
          SELECT id FROM consent_outbox
           WHERE organization_id = :org AND status = 'pending' AND next_attempt_at <= now() AND (:everything OR id IN (:ids))
           ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED)
        RETURNING id, kind, payload, attempts`,
      { replacements: { org: OBEDIEN_ORG_ID, everything: !ids, ids: ids?.length ? ids : [NO_ID] }, type: 'SELECT' }
    )) as ReportRow[];

    for (const row of rows) {
      const reply =
        row.kind === 'acknowledgement'
          ? await acknowledgeToObedien(row.payload, row.id)
          : await callObedien(row.kind === 'grant' ? '/api/v1/consent/grants' : '/api/v1/consent/withdrawals', row.payload, row.id);

      // 404 on a withdrawal: this person has no consent on record, so there is nothing to withdraw.
      if (reply.ok || (row.kind === 'withdrawal' && reply.status === 404)) {
        await sequelize.query('DELETE FROM consent_outbox WHERE organization_id = :org AND id = :id', { replacements: { org: OBEDIEN_ORG_ID, id: row.id } });
        result.sent++;
        continue;
      }
      const again = canRetry(reply) && row.attempts < MAX_ATTEMPTS;
      await sequelize.query(
        `UPDATE consent_outbox SET status = :status, last_error = :error, next_attempt_at = now() + make_interval(mins => :minutes)
          WHERE organization_id = :org AND id = :id`,
        {
          replacements: {
            org: OBEDIEN_ORG_ID,
            id: row.id,
            status: again ? 'pending' : 'failed',
            error: reply.code,
            minutes: RETRY_MINUTES[Math.min(row.attempts, RETRY_MINUTES.length) - 1]
          }
        }
      );
      if (again) {
        result.waiting++;
      } else {
        result.failed++;
        // By id and code only: the payload names a person.
        console.error(`[obedien] ${row.kind} report ${row.id} refused: ${reply.code}`);
      }
    }
    return result;
  });
}

declare global {
  var __nantaObedienReports: { timer: ReturnType<typeof setInterval> } | undefined;
}

/**
 * Retries waiting reports every 5 minutes. Once per process; only sets a timer.
 * Off with APP_ENV=development: developers' machines can share a database with
 * the live server, and one with a test key would send the live reports to the
 * test account.
 */
export function startObedienReports(env: Record<string, string | undefined> = process.env): void {
  if (globalThis.__nantaObedienReports || !obedienSecretKey(env)) return;
  if ((env.APP_ENV || '').trim().toLowerCase() === 'development') return;
  const timer = setInterval(() => {
    deliverReports().catch((error) => logFailure('retrying reports failed', error));
  }, 5 * 60 * 1000);
  timer.unref?.();
  globalThis.__nantaObedienReports = { timer };
}
