import { createHmac, timingSafeEqual } from 'node:crypto';
import { sequelize } from '../db';
import { logAudit } from '../auditLogStore';
import { findSalesManagers } from '../demoRequestIntake';
import { findHrManagers, listDepartmentManagers } from '../departmentStore';
import { notifyUsers } from '../notificationStore';
import { runAsOrg } from '../tenant/context';
import { OBEDIEN_ORG_ID, obedienProcessorId, obedienPurpose } from './config';
import { queueReport, sendReportSoon } from './reports';

// Consent changes Obedien sends to app/api/integrations/obedien/webhook.

const MAX_CLOCK_DIFFERENCE_S = 300;

/** Checks X-Obedien-Signature ("t=<unix time>,v1=<hex HMAC>") over the raw body. Pure. */
export function verifyObedienSignature(raw: string, header: string | null, secrets: string[], nowMs = Date.now()): boolean {
  const parts = (header || '').split(',').map((p) => p.trim());
  const t = parts.find((p) => p.startsWith('t='))?.slice(2) ?? '';
  if (!/^\d{1,12}$/.test(t) || Math.abs(nowMs / 1000 - Number(t)) > MAX_CLOCK_DIFFERENCE_S) return false;
  const sent = parts.filter((p) => p.startsWith('v1=')).map((p) => Buffer.from(p.slice(3)));
  return secrets.some((secret) => {
    const want = Buffer.from(createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex'));
    return sent.some((got) => got.length === want.length && timingSafeEqual(got, want));
  });
}

const STATUS = {
  'consent.granted': 'GRANTED',
  'consent.re_granted': 'GRANTED',
  'consent.withdrawn': 'WITHDRAWN',
  'consent.expired': 'EXPIRED'
} as const;

export interface ConsentEvent {
  /** The delivery: the same id can arrive twice. */
  id: string;
  /** The change itself: what an acknowledgement refers to. */
  eventId: string;
  status: 'GRANTED' | 'WITHDRAWN' | 'EXPIRED';
  revision: number;
  purposeKey: string;
  purposeVersion: number | null;
  email: string;
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** 'skip' = nothing for us to do (a test, a new kind of event, or a person with no email); null = not a valid event. Pure. */
export function parseConsentEvent(raw: string): ConsentEvent | 'skip' | null {
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!body || typeof body !== 'object' || typeof body.type !== 'string') return null;
  const status = (STATUS as Record<string, ConsentEvent['status'] | undefined>)[body.type];
  if (!status) return 'skip';
  const data = (body.data && typeof body.data === 'object' ? body.data : {}) as Record<string, unknown>;
  const event: ConsentEvent = {
    id: text(body.id, 100),
    eventId: text(body.eventId, 100),
    status,
    revision: Number(body.grantRevision),
    purposeKey: text(data.purposeKey, 120),
    purposeVersion: Number.isSafeInteger(data.purposeVersion) ? (data.purposeVersion as number) : null,
    email: text(data.principalEmail, 320).toLowerCase()
  };
  if (!event.id || !event.purposeKey || !Number.isSafeInteger(event.revision) || event.revision < 0) return null;
  return event.email ? event : 'skip';
}

/**
 * Applies one change. An event counts only when its revision is higher than the
 * last one applied for that person and purpose, which also drops a delivery that
 * arrives twice. Everything is one transaction: if any of it fails, nothing is
 * kept and Obedien's retry starts clean.
 *
 * Marketing: a withdrawal or expiry goes on the opt-out list that every
 * promotional mail already checks. A renewed consent takes the person off it
 * again, but only an entry Obedien made (source 'obedien'): an unsubscribe
 * Obedien never confirmed stays.
 */
export async function applyConsentEvent(event: ConsentEvent): Promise<'applied' | 'ignored'> {
  const isMarketing = event.purposeKey === obedienPurpose('marketing')?.key;
  const stopped = event.status !== 'GRANTED';
  let reportId = '';

  const stateId = await runAsOrg(OBEDIEN_ORG_ID, () =>
    sequelize.transaction(async (transaction) => {
      const rows = (await sequelize.query(
        `INSERT INTO consent_states (organization_id, email, purpose_key, purpose_version, status, grant_revision, last_delivery_id)
         VALUES (:org, :email, :purposeKey, :purposeVersion, :status, :revision, :id)
         ON CONFLICT (organization_id, email, purpose_key) DO UPDATE
           SET purpose_version = EXCLUDED.purpose_version, status = EXCLUDED.status, grant_revision = EXCLUDED.grant_revision,
               last_delivery_id = EXCLUDED.last_delivery_id, updated_at = now()
           WHERE consent_states.grant_revision < EXCLUDED.grant_revision
         RETURNING id`,
        {
          replacements: { org: OBEDIEN_ORG_ID, email: event.email, purposeKey: event.purposeKey, purposeVersion: event.purposeVersion, status: event.status, revision: event.revision, id: event.id },
          type: 'SELECT',
          transaction
        }
      )) as { id: string }[];
      if (!rows.length) return null;
      if (!isMarketing) return rows[0].id;

      if (stopped) {
        await sequelize.query(
          `INSERT INTO email_unsubscribes (organization_id, email, source) VALUES (:org, :email, 'obedien')
           ON CONFLICT (organization_id, email) DO UPDATE SET source = 'obedien', updated_at = now()`,
          { replacements: { org: OBEDIEN_ORG_ID, email: event.email }, transaction }
        );
        // True as soon as this commits: every promotional mail checks the list first.
        // The other purposes are stopped by people, who confirm it in Obedien themselves.
        if (obedienProcessorId() && event.eventId) {
          reportId = await queueReport(
            'acknowledgement',
            { event_id: event.eventId, grant_revision: event.revision, status: 'processing_stopped', occurred_at: new Date().toISOString(), evidence: { reference: `matrixiq-opt-out-${event.id}` } },
            transaction
          );
        }
      } else {
        await sequelize.query("DELETE FROM email_unsubscribes WHERE organization_id = :org AND email = :email AND source = 'obedien'", {
          replacements: { org: OBEDIEN_ORG_ID, email: event.email },
          transaction
        });
      }
      return rows[0].id;
    })
  );

  if (!stateId) return 'ignored';
  if (reportId) sendReportSoon(reportId);
  if (stopped && !isMarketing) {
    void runAsOrg(OBEDIEN_ORG_ID, () => tellPeople(event, stateId)).catch((error) =>
      console.error('[obedien] could not notify about a withdrawal:', error instanceof Error ? error.message : error)
    );
  }
  return 'applied';
}

/** Calls and interviews are made by people, so people have to be told to stop. */
async function tellPeople(event: ConsentEvent, stateId: string): Promise<void> {
  const what = event.status === 'EXPIRED' ? 'has expired' : 'was withdrawn';
  const note = 'Then record what was done in Obedien → Obligations.';

  if (event.purposeKey === obedienPurpose('recruitment')?.key) {
    await notifyUsers(findHrManagers(await listDepartmentManagers()).map((m) => m.username), {
      title: `Recruitment consent ${what}`,
      body: `The consent of ${event.email} to process their job application ${what}. Stop processing it. ${note}`,
      type: 'consent_recruitment_stopped',
      entityType: 'consent',
      entityId: stateId
    });
    return;
  }
  if (event.purposeKey !== obedienPurpose('contact')?.key) return;

  const leads = (await sequelize.query(
    `SELECT l.id, u.username FROM leads l
       LEFT JOIN users u ON u.id = COALESCE(l.assigned_to_id, l.created_by) AND u.organization_id = l.organization_id
      WHERE l.organization_id = :org AND lower(l.email) = :email AND l.deleted_at IS NULL
      ORDER BY l.created_at DESC LIMIT 20`,
    { replacements: { org: OBEDIEN_ORG_ID, email: event.email }, type: 'SELECT' }
  )) as { id: string; username: string | null }[];
  for (const lead of leads) {
    await logAudit({ by: 'system', role: 'system', entityType: 'lead', entityId: lead.id, action: `Consent to be contacted ${what}`, previousStatus: '', newStatus: '', remarks: 'Reported by Obedien', ip: '' });
  }
  const managers = (await findSalesManagers()).map((m) => m.username);
  await notifyUsers([...managers, ...leads.map((l) => l.username || '')], {
    title: `Stop contacting: consent ${what}`,
    body: `The consent of ${event.email} to be contacted ${what}. Do not call or write to them. ${note}`,
    type: 'consent_contact_stopped',
    entityType: 'consent',
    entityId: stateId
  });
}
