import { SESClient, SendEmailCommand, SendRawEmailCommand } from '@aws-sdk/client-ses';
import { buildRawMime, embedLocalImages } from './inlineImages';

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

// APP_ENV=development stops every send: the mail is logged, not delivered.
// Unset or any other value (production) sends as usual, so a server without
// APP_ENV keeps mailing.
export function isEmailSuppressed(): boolean {
  return (process.env.APP_ENV || '').trim().toLowerCase() === 'development';
}

export async function sendEmail(input: SendEmailInput): Promise<void> {
  const toAddresses = Array.isArray(input.to) ? input.to : [input.to];

  if (isEmailSuppressed()) {
    console.info(`[email] APP_ENV=development — not sent: "${input.subject}" to ${toAddresses.join(', ')}`);
    return;
  }

  if (!isEmailConfigured()) {
    console.warn(
      `[email] AWS SES is not configured (missing AWS_REGION / AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_SES_FROM_EMAIL) — skipped "${input.subject}" to ${toAddresses.join(', ')}`
    );
    return;
  }

  // The logo (and any other image from public/) travels inside the mail, so
  // Outlook/Gmail show it without a "show images" click. No embeddable image
  // (or it could not be read) -> the plain send below, exactly as before.
  const embedded = await embedLocalImages(input.html).catch(() => ({ html: input.html, images: [] }));
  if (embedded.images.length) {
    const raw = buildRawMime({
      from: process.env.AWS_SES_FROM_EMAIL!,
      to: toAddresses,
      subject: input.subject,
      html: embedded.html,
      text: input.text,
      images: embedded.images
    });
    const orgPromise = startEmailOrgResolution();
    await getClient().send(new SendRawEmailCommand({
      Source: process.env.AWS_SES_FROM_EMAIL,
      Destinations: toAddresses,
      ConfigurationSetName: process.env.SES_CONFIG_SET || undefined,
      RawMessage: { Data: Buffer.from(raw, 'utf8') }
    }));
    countEmailsSent(orgPromise, toAddresses.length);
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
