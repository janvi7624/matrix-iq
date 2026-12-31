import { createHmac } from 'node:crypto';
import { obedienApiBase, obedienProcessorId, obedienSecretKey, obedienWebhookSecrets } from './config';

// Calls to the Obedien API. Server only: every call carries a secret.
// Nothing here logs a request or an answer — both hold personal data.

const TIMEOUT_MS = 8000;

export interface ObedienReply {
  ok: boolean;
  /** 0 = no answer (network error, timeout, not set up). */
  status: number;
  /** Obedien's error code, safe to log. '' when ok. */
  code: string;
  data: Record<string, unknown>;
  retryAfterMs: number;
}

const NO_ANSWER: ObedienReply = { ok: false, status: 0, code: 'NO_ANSWER', data: {}, retryAfterMs: 0 };

async function post(path: string, body: string, headers: Record<string, string>): Promise<ObedienReply> {
  const base = obedienApiBase();
  if (!base) return NO_ANSWER;
  try {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    const json = (await res.json().catch(() => null)) as { data?: Record<string, unknown>; error?: { code?: unknown } } | null;
    const code = typeof json?.error?.code === 'string' ? json.error.code.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 80) : '';
    return {
      ok: res.ok,
      status: res.status,
      code: res.ok ? '' : code || `HTTP_${res.status}`,
      data: json?.data ?? {},
      retryAfterMs: Math.max(0, Number(res.headers.get('retry-after')) || 0) * 1000
    };
  } catch {
    return NO_ANSWER;
  }
}

/** A connected-app call, with the ak_ key. */
export async function callObedien(path: string, body: unknown, idempotencyKey?: string): Promise<ObedienReply> {
  const key = obedienSecretKey();
  if (!key) return NO_ANSWER;
  return post(path, JSON.stringify(body), { authorization: `Bearer ${key}`, ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}) });
}

/** Tells Obedien we acted on a withdrawal or expiry: signed with the webhook secret, not the ak_ key. */
export async function acknowledgeToObedien(body: unknown, idempotencyKey: string): Promise<ObedienReply> {
  const processorId = obedienProcessorId();
  const [secret] = obedienWebhookSecrets();
  if (!processorId || !secret) return NO_ANSWER;
  const raw = JSON.stringify(body);
  const t = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', secret).update(`ack.v1.${t}.${raw}`).digest('hex');
  return post('/api/v1/consent/acknowledgements', raw, {
    'x-obedien-processor-id': processorId,
    'x-obedien-signature': `t=${t},v1=${signature}`,
    'idempotency-key': idempotencyKey
  });
}

/** No answer, a refused key, too many requests, or a fault at their end: the same call can work later. */
export function canRetry(reply: ObedienReply): boolean {
  return [0, 401, 403, 408, 425, 429].includes(reply.status) || reply.status >= 500;
}

/**
 * A short-lived token that lets the web collector record a choice for this
 * address. The visitor typed it and nobody checked it, so it is stated as
 * UNVERIFIED — never claim more than we know.
 */
export async function requestIdentityAssertion(email: string, origin: string): Promise<string | null> {
  const reply = await callObedien('/api/v1/consent/collector/identity-assertions', { principalEmail: email, origin, identityAssurance: 'UNVERIFIED' });
  if (reply.ok && typeof reply.data.assertion === 'string') return reply.data.assertion;
  console.error(`[obedien] identity assertion refused: ${reply.code}`);
  return null;
}

/** Obedien could not be asked. Whatever needed the answer must not go ahead. */
export class ConsentUnknownError extends Error {
  constructor(code: string) {
    super(`Consent could not be checked with Obedien (${code}).`);
    this.name = 'ConsentUnknownError';
  }
}

const RATE_LIMIT_TRIES = 3;
const RATE_LIMIT_WAIT_MS = 2000;
const RATE_LIMIT_MAX_WAIT_MS = 15_000;

/**
 * Whether this person's data may be used for the purpose right now. Asked just
 * before each use and never cached, so a withdrawal counts at once. Only an
 * explicit yes is a yes; no answer at all throws ConsentUnknownError.
 */
export async function isPermitted(email: string, purposeKey: string): Promise<boolean> {
  for (let attempt = 1; ; attempt++) {
    const reply = await callObedien('/api/v1/consent/decisions', { principalEmail: email, purposeKey });
    if (reply.ok) return reply.data.permit === true;
    if (reply.status === 429 && attempt < RATE_LIMIT_TRIES) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(reply.retryAfterMs || RATE_LIMIT_WAIT_MS, RATE_LIMIT_MAX_WAIT_MS)));
      continue;
    }
    if (canRetry(reply)) throw new ConsentUnknownError(reply.code);
    return false;
  }
}
