// Platform team session (docs/platform-multi-tenancy-design.md D4). Completely
// separate from an organization's session (lib/auth.ts): its own cookie, its
// own signing domain, its own claims. Web Crypto only, so proxy.ts can verify
// it without a database (same constraint lib/auth.ts works under).
//
// Two stages, because login is password THEN a two-factor code:
//   'mfa'  — password accepted; only good for the code step, 10 minutes.
//   'full' — code accepted; reaches /platform, 8 hours.
//
// Signed with PLATFORM_SESSION_SECRET (falls back to ADMIN_SESSION_SECRET).
// Every signature covers the "platform-session:" prefix as well, so an
// organization's login token can never verify as a platform token even when
// both use the same secret.

export const PLATFORM_COOKIE = 'mx_platform_session';

/**
 * Is two-factor required for platform login? Off unless PLATFORM_MFA=required.
 * When off, email + password signs straight in; a platform user who has
 * already turned two-factor on is still asked for their code.
 */
export function platformMfaRequired(): boolean {
  return (process.env.PLATFORM_MFA || '').trim().toLowerCase() === 'required';
}
export type PlatformRole = 'owner' | 'admin' | 'support' | 'billing';
export type PlatformStage = 'mfa' | 'full';

export interface PlatformSession {
  sub: string;
  email: string;
  role: PlatformRole;
  stage: PlatformStage;
  /** Issued at (ms). Tokens from before Phase 9 have none and read as 0. */
  iat?: number;
  exp: number;
}

const DOMAIN = 'platform-session:';
export const PLATFORM_MFA_TTL_MS = 10 * 60 * 1000;
export const PLATFORM_FULL_TTL_MS = 8 * 60 * 60 * 1000;

const encoder = new TextEncoder();

function secret(): string | null {
  return process.env.PLATFORM_SESSION_SECRET || process.env.ADMIN_SESSION_SECRET || null;
}

function toBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (const b of arr) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function key(raw: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(raw), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function createPlatformToken(user: { id: string; email: string; role: PlatformRole }, stage: PlatformStage, now = Date.now()): Promise<string> {
  const s = secret();
  if (!s) throw new Error('PLATFORM_SESSION_SECRET (or ADMIN_SESSION_SECRET) is not configured');
  const payload: PlatformSession = {
    sub: user.id,
    email: user.email,
    role: user.role,
    stage,
    iat: now,
    exp: now + (stage === 'full' ? PLATFORM_FULL_TTL_MS : PLATFORM_MFA_TTL_MS)
  };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('HMAC', await key(s), encoder.encode(DOMAIN + body));
  return `${body}.${toBase64Url(sig)}`;
}

export async function verifyPlatformToken(token: string | undefined | null, now = Date.now()): Promise<PlatformSession | null> {
  const s = secret();
  if (!token || !s) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await key(s), fromBase64Url(sig) as BufferSource, encoder.encode(DOMAIN + body));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as PlatformSession;
    if (!payload.exp || now > payload.exp) return null;
    if (payload.stage !== 'mfa' && payload.stage !== 'full') return null;
    return payload;
  } catch {
    return null;
  }
}

export function platformCookieOptions(stage: PlatformStage) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict' as const,
    path: '/',
    maxAge: Math.floor((stage === 'full' ? PLATFORM_FULL_TTL_MS : PLATFORM_MFA_TTL_MS) / 1000)
  };
}
