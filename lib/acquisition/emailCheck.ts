import { GetEmailAddressInsightsCommand, SESv2Client, type MailboxValidation } from '@aws-sdk/client-sesv2';
import type { EmailStatus } from './contactInput';

// Is a contact's address likely to accept mail? Amazon SES Email Validation,
// the same supplier the app already sends through. It does not send anything
// to the address. $0.01 a check, so it runs only when someone asks for it.
//
// Needs the IAM permission ses:GetEmailAddressInsights on the AWS key.

/** New checks per organisation in 24 hours. */
export const DAILY_CHECK_LIMIT = 50;
const TIMEOUT_MS = 20_000;

export type CheckedStatus = Extract<EmailStatus, 'verified' | 'risky' | 'invalid'>;

/** `message` is safe to show; the cause goes to the server log only. */
export class EmailCheckError extends Error {
  constructor(readonly code: 'not_configured' | 'not_allowed' | 'busy' | 'unavailable', message: string) {
    super(message);
    this.name = 'EmailCheckError';
  }
}

/**
 * SES verdicts -> our status. LOW means "weak or no indication", not "no": a
 * mail server that will not say is common, so a LOW verdict alone is only
 * risky. Invalid needs a broken address or domain, or both the overall and the
 * mailbox verdict to be LOW. null = the answer had no overall verdict.
 */
export function statusFromInsights(v: MailboxValidation | undefined): CheckedStatus | null {
  const overall = v?.IsValid?.ConfidenceVerdict;
  if (overall !== 'HIGH' && overall !== 'MEDIUM' && overall !== 'LOW') return null;
  const e = v?.Evaluations;
  if (e?.HasValidSyntax?.ConfidenceVerdict === 'LOW' || e?.HasValidDnsRecords?.ConfidenceVerdict === 'LOW') return 'invalid';
  if (overall === 'LOW') return e?.MailboxExists?.ConfidenceVerdict === 'LOW' ? 'invalid' : 'risky';
  if (e?.IsDisposable?.ConfidenceVerdict === 'HIGH' || e?.IsRandomInput?.ConfidenceVerdict === 'HIGH') return 'risky';
  return overall === 'HIGH' ? 'verified' : 'risky';
}

export function isEmailCheckConfigured(): boolean {
  return Boolean(process.env.AWS_REGION && process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);
}

let client: SESv2Client | null = null;

export async function checkEmailAddress(email: string): Promise<CheckedStatus> {
  if (!isEmailCheckConfigured()) throw new EmailCheckError('not_configured', 'Email checking is not set up: Amazon SES has no credentials on this server.');
  client ??= new SESv2Client({ region: process.env.AWS_REGION, maxAttempts: 2 });
  let status: CheckedStatus | null;
  try {
    const r = await client.send(new GetEmailAddressInsightsCommand({ EmailAddress: email }), { abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
    status = statusFromInsights(r.MailboxValidation);
  } catch (error) {
    const name = (error as { name?: string })?.name || 'Error';
    // The name only: an SES message can repeat the address.
    console.error('[acquisition] email check failed:', name);
    if (/AccessDenied|NotAuthorized|UnrecognizedClient|InvalidClientToken|SignatureDoesNotMatch/i.test(name)) {
      throw new EmailCheckError('not_allowed', 'Amazon SES refused the check. The AWS key needs the ses:GetEmailAddressInsights permission.');
    }
    if (/TooManyRequests|Throttl|Timeout|Abort/i.test(name)) throw new EmailCheckError('busy', 'Amazon SES is busy. Try again in a minute.');
    throw new EmailCheckError('unavailable', 'The email could not be checked. Try again later.');
  }
  if (!status) throw new EmailCheckError('unavailable', 'Amazon SES could not tell for this address. It stays unchecked.');
  return status;
}
