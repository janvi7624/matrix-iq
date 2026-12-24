import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { base32Decode, base32Encode, hotp, totpAt, verifyTotp, generateTotpSecret } from '../../lib/platform/totp';
import { createPlatformToken, verifyPlatformToken, PLATFORM_MFA_TTL_MS } from '../../lib/platform/session';
import { hostSlug, isValidOrgSlug, orgLoginUrl } from '../../lib/tenant/hostSlug';
import { beginPlatformAttempt } from '../../lib/platform/viewer';
import { __resetRateLimitsForTests } from '../../lib/platform/rateLimits';

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('../../lib/platform/store', () => ({ findPlatformUserById: async () => null }));

// RFC 6238 appendix B: secret "12345678901234567890" (ASCII), SHA-1, 8 digits.
// We use 6 digits, i.e. the last 6 of each published value.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP', () => {
  it('matches the RFC 6238 test vectors', () => {
    expect(totpAt(RFC_SECRET, 59_000)).toBe('287082');
    expect(totpAt(RFC_SECRET, 1_111_111_109_000)).toBe('081804');
    expect(totpAt(RFC_SECRET, 1_234_567_890_000)).toBe('005924');
    expect(totpAt(RFC_SECRET, 2_000_000_000_000)).toBe('279037');
  });

  it('round-trips base32', () => {
    const bytes = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255, 7]);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    expect(hotp(Buffer.from('12345678901234567890'), 0)).toBe('755224'); // RFC 4226 vector
  });

  it('accepts the current code and one step of drift, nothing else', () => {
    const secret = generateTotpSecret();
    const now = 1_700_000_000_000;
    expect(verifyTotp(secret, totpAt(secret, now), now)).toBe(true);
    expect(verifyTotp(secret, totpAt(secret, now - 30_000), now)).toBe(true);
    expect(verifyTotp(secret, totpAt(secret, now - 90_000), now)).toBe(false);
    expect(verifyTotp(secret, '12345', now)).toBe(false);
    expect(verifyTotp(secret, 'abcdef', now)).toBe(false);
  });
});

describe('platform session', () => {
  beforeEach(() => vi.stubEnv('PLATFORM_SESSION_SECRET', 'test-secret-for-platform'));
  afterEach(() => vi.unstubAllEnvs());

  it('signs and verifies, keeping the stage', async () => {
    const token = await createPlatformToken({ id: 'u1', email: 'a@b.co', role: 'owner' }, 'mfa');
    const session = await verifyPlatformToken(token);
    expect(session?.stage).toBe('mfa');
    expect(session?.role).toBe('owner');
  });

  it('rejects tampering and expiry', async () => {
    const now = Date.now();
    const token = await createPlatformToken({ id: 'u1', email: 'a@b.co', role: 'admin' }, 'mfa', now);
    const [body, sig] = token.split('.');
    const forged = Buffer.from(Buffer.from(body, 'base64url').toString().replace('"mfa"', '"full"')).toString('base64url');
    expect(await verifyPlatformToken(`${forged}.${sig}`)).toBeNull();
    expect(await verifyPlatformToken(token, now + PLATFORM_MFA_TTL_MS + 1)).toBeNull();
  });

  it('never accepts a token signed for another purpose with the same secret', async () => {
    // An organization login token is signed over the bare payload; platform
    // tokens over "platform-session:" + payload — so one can't pass as the other.
    const payload = Buffer.from(JSON.stringify({ sub: 'u1', email: 'a@b.co', role: 'owner', stage: 'full', exp: Date.now() + 60_000 })).toString('base64url');
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('test-secret-for-platform'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))).toString('base64url');
    expect(await verifyPlatformToken(`${payload}.${sig}`)).toBeNull();
  });
});

describe('organization addresses', () => {
  it('reads the slug from <slug>.<base domain>', () => {
    expect(hostSlug('acme.matrixiq.app', 'matrixiq.app')).toBe('acme');
    expect(hostSlug('ACME.localhost:3000', 'localhost:3000')).toBe('acme');
    expect(hostSlug('matrixiq.app', 'matrixiq.app')).toBeNull();
    expect(hostSlug('platform.matrixiq.app', 'matrixiq.app')).toBeNull();
    expect(hostSlug('a.b.matrixiq.app', 'matrixiq.app')).toBeNull();
    expect(hostSlug('matrix-iq.nantatech.com', 'matrixiq.app')).toBeNull();
    expect(hostSlug('acme.matrixiq.app', '')).toBeNull();
  });

  it('validates slugs', () => {
    expect(isValidOrgSlug('acme')).toBe(true);
    expect(isValidOrgSlug('acme-systems-2')).toBe(true);
    for (const bad of ['ab', 'Acme', '-acme', 'acme-', 'ac me', 'platform', 'www']) expect(isValidOrgSlug(bad)).toBe(false);
  });

  it('builds the sign-in address', () => {
    vi.stubEnv('PLATFORM_BASE_DOMAIN', 'matrixiq.app');
    vi.stubEnv('APP_URL', 'https://matrix-iq.nantatech.com');
    expect(orgLoginUrl('acme')).toBe('https://acme.matrixiq.app/login');
    expect(orgLoginUrl('nanta')).toBe('https://matrix-iq.nantatech.com/login');
    vi.unstubAllEnvs();
  });
});

describe('platform login lockout', () => {
  it('locks after 5 counted attempts in the window and clears on success', async () => {
    __resetRateLimitsForTests();
    const keys = ['email:x@y.z'];
    const now = 1_000_000;
    for (let i = 0; i < 5; i++) expect(await beginPlatformAttempt(keys, now)).not.toBeNull();
    expect(await beginPlatformAttempt(keys, now)).toBeNull();
    const later = await beginPlatformAttempt(keys, now + 16 * 60 * 1000);
    expect(later).not.toBeNull();
    await later!.clear();
    for (let i = 0; i < 5; i++) expect(await beginPlatformAttempt(keys, now + 16 * 60 * 1000)).not.toBeNull();
  });
});
