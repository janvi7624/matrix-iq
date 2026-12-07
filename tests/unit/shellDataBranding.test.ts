import { describe, it, expect, beforeEach, vi } from 'vitest';

// Minimal browser globals: the store keeps the sidebar in sessionStorage and
// the last-seen organization branding in localStorage.
const session = new Map<string, string>();
const local = new Map<string, string>();
const storageOf = (m: Map<string, string>) => ({
  getItem: (k: string) => m.get(k) ?? null,
  setItem: (k: string, v: string) => void m.set(k, v),
  removeItem: (k: string) => void m.delete(k)
});
(globalThis as unknown as { window: unknown }).window = { sessionStorage: storageOf(session), localStorage: storageOf(local) };

const fetchMock = vi.fn();
globalThis.fetch = fetchMock as unknown as typeof fetch;

const BRANDING = { orgId: 'o1', slug: 'acme', displayName: 'Acme', logoUrl: null, primaryColor: '#dc2626', emailSenderName: 'Acme', letterhead: { legalName: 'ACME', addressLines: [], gstin: '', pan: '', stateName: '', phone: '', email: '', website: '' }, poweredBy: 'Powered by MatrixIQ' };
const SIDEBAR = { modules: [], viewer: null, badges: {}, branding: BRANDING };

async function freshStore() {
  vi.resetModules();
  const fc = await import('../../lib/fetchCached');
  const store = await import('../../lib/shellDataStore');
  return { ...store, clearFetchCache: fc.clearFetchCache };
}

beforeEach(() => {
  session.clear();
  local.clear();
  fetchMock.mockReset();
});

describe('shellDataStore — organization branding', () => {
  it('carries the branding from /api/sidebar and remembers it for the next tab', async () => {
    const s = await freshStore();
    fetchMock.mockImplementation(() => Promise.resolve({ ok: true, json: () => Promise.resolve(SIDEBAR) }));
    const payload = await s.loadSidebarData();
    expect(payload?.branding?.displayName).toBe('Acme');
    expect(JSON.parse(local.get('mx-org-branding') ?? 'null')?.displayName).toBe('Acme');
  });

  it('an older payload without branding reads as null, not undefined', async () => {
    const s = await freshStore();
    fetchMock.mockImplementation(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ modules: [], viewer: null, badges: {} }) }));
    expect((await s.loadSidebarData())?.branding).toBeNull();
  });

  it('sign-out forgets the person’s menu but keeps the address’s branding', async () => {
    const s = await freshStore();
    s.rememberOrgBranding(BRANDING);
    s.clearFetchCache();
    expect(local.has('mx-org-branding')).toBe(true);
  });
});
