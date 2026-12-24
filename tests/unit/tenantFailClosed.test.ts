import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Phase 0 hardening (docs/enterprise-saas-audit.md S4): when no organization
// is known, nothing may silently fall back to NANTA once scoping is enforced.
// Covers the settings resolver (configOrgId, also used by module config), the
// shared in-process cache, and branding.

vi.mock('../../lib/tenant/requestOrg', () => ({ requestOrgId: async () => null }));

import { runAsOrg, runUnscoped } from '../../lib/tenant/context';
import { configOrgId, missingOrgFallback } from '../../lib/tenant/configOrg';
import { NANTA_ORG_ID } from '../../lib/tenant/organizations';
import { cached, invalidateCache } from '../../lib/memoCache';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';

beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('missingOrgFallback', () => {
  it('throws in enforce mode', () => {
    expect(() => missingOrgFallback('settings', 'enforce')).toThrow(/Tenant scope missing: settings/);
  });

  it('keeps NANTA in observe mode, and logs the call site', () => {
    expect(missingOrgFallback('observe-probe', 'observe')).toBe(NANTA_ORG_ID);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('no organization for observe-probe'));
  });

  it('keeps NANTA silently with scoping off (single-organization behaviour unchanged)', () => {
    expect(missingOrgFallback('off-probe', 'off')).toBe(NANTA_ORG_ID);
    expect(console.warn).not.toHaveBeenCalled();
  });
});

describe('configOrgId', () => {
  it('uses the running organization', async () => {
    vi.stubEnv('TENANT_SCOPING', 'enforce');
    await expect(runAsOrg(ORG_A, () => configOrgId())).resolves.toBe(ORG_A);
  });

  it('refuses, rather than reading NANTA settings, with no organization under enforce', async () => {
    vi.stubEnv('TENANT_SCOPING', 'enforce');
    await expect(configOrgId('module config')).rejects.toThrow(/module config/);
  });
});

describe('memoCache keys', () => {
  it('never shares a value between organizations', async () => {
    vi.stubEnv('TENANT_SCOPING', 'enforce');
    invalidateCache('phase0-probe');
    await runAsOrg(ORG_A, () => cached('phase0-probe', 60_000, async () => 'A-secret'));
    const seenByB = await runAsOrg(ORG_B, () => cached('phase0-probe', 60_000, async () => 'B-value'));
    expect(seenByB).toBe('B-value');
  });

  it('with no organization under enforce, refuses instead of serving a cached NANTA value', async () => {
    vi.stubEnv('TENANT_SCOPING', 'enforce');
    invalidateCache('phase0-nanta');
    await runAsOrg(NANTA_ORG_ID, () => cached('phase0-nanta', 60_000, async () => 'nanta-rows'));
    const loader = vi.fn(async () => 'x');
    await expect(cached('phase0-nanta', 60_000, loader)).rejects.toThrow(/Tenant scope missing: cache/);
    expect(loader).not.toHaveBeenCalled();
  });

  it('keeps deliberate cross-organization work in its own bucket', async () => {
    vi.stubEnv('TENANT_SCOPING', 'enforce');
    invalidateCache('phase0-unscoped');
    await runAsOrg(NANTA_ORG_ID, () => cached('phase0-unscoped', 60_000, async () => 'nanta'));
    await expect(runUnscoped(() => cached('phase0-unscoped', 60_000, async () => 'platform'))).resolves.toBe('platform');
  });
});
