import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';

// Centralized AWS SES sender — every feature (user creation now, quotations/
// demos/approvals later) goes through this one function instead of touching
// the AWS SDK directly. Credentials/config come entirely from env vars (see
// .env.example); nothing here is hardcoded.
export interface SendEmailInput {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
}

let sesClient: SESClient | null = null;

function getClient(): SESClient {
  if (!sesClient) {
    sesClient = new SESClient({ region: process.env.AWS_REGION });
  }
  return sesClient;
}

// Lets callers skip the send (and log a clear reason) instead of throwing
// when SES hasn't been configured yet — keeps the app usable before AWS
// credentials are provisioned, per the "configuration-ready, no fake
// credentials" requirement.
export function isEmailConfigured(): boolean {
  return Boolean(
    process.env.AWS_REGION && process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY && process.env.AWS_SES_FROM_EMAIL
  );
}

// Per-organization email counter (organization_usage_daily, metric
// 'emails_sent', one per recipient) for the platform cost report. The org is
// resolved like lib/tenant/scoping.ts sqlOrgId — job context (runAsOrg) →
// the request's session → NANTA — but it never throws and never delays or
// fails a send: resolution starts before the send, the write is
// fire-and-forget, and every error is swallowed. Sends inside runUnscoped
// (platform-level mail) belong to no organization and are not counted.
function startEmailOrgResolution(): Promise<string | null> {
  return (async () => {
    const { getTenantContext } = await import('../tenant/context');
    const ctx = getTenantContext();
    if (ctx?.unscoped) return null;
    if (ctx?.orgId) return ctx.orgId;
    const { requestOrgId } = await import('../tenant/requestOrg');
    const { NANTA_ORG_ID } = await import('../tenant/organizations');
    return (await requestOrgId().catch(() => null)) || NANTA_ORG_ID;
  })().catch(() => null);
}

function countEmailsSent(orgPromise: Promise<string | null>, recipients: number): void {
  void (async () => {
    try {
      const orgId = await orgPromise;
      if (!orgId) return;
      const { incrementOrgUsage } = await import('../platform/usage');
      await incrementOrgUsage(orgId, 'emails_sent', recipients);
    } catch (error) {
      console.warn('[email] usage counter not updated', error instanceof Error ? error.message : error);
    }
  })();
}

export async function sendEmail(input: SendEmailInput): Promise<void> {
  const toAddresses = Array.isArray(input.to) ? input.to : [input.to];

  if (!isEmailConfigured()) {
    console.warn(
      `[email] AWS SES is not configured (missing AWS_REGION / AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_SES_FROM_EMAIL) — skipped "${input.subject}" to ${toAddresses.join(', ')}`
    );
    return;
  }

  const command = new SendEmailCommand({
    Source: process.env.AWS_SES_FROM_EMAIL,
    Destination: { ToAddresses: toAddresses },
    ConfigurationSetName: process.env.SES_CONFIG_SET || undefined,
    Message: {
      Subject: { Data: input.subject, Charset: 'UTF-8' },
      Body: {
        Html: { Data: input.html, Charset: 'UTF-8' },
        ...(input.text ? { Text: { Data: input.text, Charset: 'UTF-8' } } : {})
      }
    }
  });

  const orgPromise = startEmailOrgResolution();
  await getClient().send(command);
  countEmailsSent(orgPromise, toAddresses.length);
}
