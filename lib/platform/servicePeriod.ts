import type { Transaction } from 'sequelize';
import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';
import { addDays, istDate, istInstant, isIsoDate } from '../dailyReportTime';
import { NANTA_ORG_ID } from '../tenant/organizations';
import { invalidateOrgStatus } from '../tenant/orgStatus';

// Changing when an organization's trial or subscription ends
// (lib/platform/serviceLifecycle.ts): by hand from the Platform panel, or by
// a paid subscription invoice. Either way a stopped organization works again
// at once, because the state is worked out from the date.

export class ServicePeriodError extends Error {}

export interface ServicePeriodInput {
  kind: 'trial' | 'subscription';
  /** The last day of service, yyyy-mm-dd. null = a subscription with no end date. */
  endsOn: string | null;
}

/** Pure. */
export function parseServicePeriod(raw: unknown, now: Date): ServicePeriodInput {
  const body = (raw ?? {}) as { kind?: unknown; endsOn?: unknown };
  if (body.kind !== 'trial' && body.kind !== 'subscription') throw new ServicePeriodError('Pick a trial or a subscription.');
  if (body.endsOn === null && body.kind === 'subscription') return { kind: 'subscription', endsOn: null };
  if (!isIsoDate(body.endsOn)) throw new ServicePeriodError('Pick the last day of service.');
  const today = istDate(now);
  if (body.endsOn < today) throw new ServicePeriodError('The last day of service can’t be in the past.');
  if (body.endsOn > addDays(today, 5 * 366)) throw new ServicePeriodError('Pick a date within the next 5 years.');
  return { kind: body.kind, endsOn: body.endsOn };
}

export async function setServicePeriod(orgId: string, input: ServicePeriodInput): Promise<void> {
  await runUnscoped(() =>
    sequelize.query(
      input.kind === 'trial'
        ? `UPDATE organizations SET status = 'trial', trial_ends_at = :trialEndsAt,
             profile = COALESCE(profile, '{}'::jsonb) - 'subscriptionEndsOn' - 'serviceNotice', updated_at = NOW()
           WHERE id = :orgId AND status NOT IN ('suspended', 'deleted')`
        : `UPDATE organizations SET status = 'active', trial_ends_at = NULL,
             profile = (COALESCE(profile, '{}'::jsonb) - 'subscriptionEndsOn' - 'serviceNotice') || CAST(:patch AS jsonb), updated_at = NOW()
           WHERE id = :orgId AND status NOT IN ('suspended', 'deleted')`,
      {
        replacements: {
          orgId,
          // The whole last day counts.
          trialEndsAt: input.endsOn ? istInstant(input.endsOn, '23:59').toISOString() : null,
          patch: JSON.stringify(input.endsOn ? { subscriptionEndsOn: input.endsOn } : {})
        }
      }
    )
  );
  invalidateOrgStatus(orgId);
}

/**
 * A subscription invoice was paid in full: service runs to the end of the
 * period it bills. Only ever moves the end later. A trial becomes a
 * subscription; an organization whose subscription has no end date keeps
 * having none.
 */
export async function extendServiceForPaidInvoice(orgId: string, periodEnd: string, transaction: Transaction): Promise<void> {
  if (orgId === NANTA_ORG_ID) return;
  await runUnscoped(() =>
    sequelize.query(
      `UPDATE organizations SET
         profile = (COALESCE(profile, '{}'::jsonb) - 'pausedFrom') || jsonb_build_object('subscriptionEndsOn', to_char(GREATEST(
           CAST(:periodEnd AS date),
           CAST(profile->>'subscriptionEndsOn' AS date),
           CASE WHEN status = 'trial' OR profile->>'pausedFrom' = 'trial' THEN CAST(trial_ends_at AT TIME ZONE 'Asia/Kolkata' AS date) END
         ), 'YYYY-MM-DD')),
         trial_ends_at = CASE WHEN status = 'trial' OR profile->>'pausedFrom' = 'trial' THEN NULL ELSE trial_ends_at END,
         status = CASE WHEN status IN ('trial', 'past_due') THEN 'active' ELSE status END,
         updated_at = NOW()
       WHERE id = :orgId AND status IN ('trial', 'active', 'past_due', 'suspended')
         AND (status = 'trial' OR profile->>'pausedFrom' = 'trial' OR profile->>'subscriptionEndsOn' IS NOT NULL)`,
      { replacements: { orgId, periodEnd }, transaction }
    )
  );
  // Read again once the payment has been committed.
  transaction.afterCommit(() => invalidateOrgStatus(orgId));
}
