import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// What makes the main page quick, and the limits that keep it correct.

const st = vi.hoisted(() => ({ control: vi.fn() }));
vi.mock('../../lib/infrastructure/controlPlane', () => ({ controlPlaneSelect: st.control }));

import { clearUserOrgMemory, forgetUser, recall, remember } from '../../lib/userOrgMemory';
import { findUserDirectoryEntry, recordUserInDirectory, removeUserFromDirectory } from '../../lib/userDirectory';

const ROW = { user_id: 'u1', organization_id: 'org-1', username: 'qa' };

beforeEach(() => {
  clearUserOrgMemory();
  st.control.mockReset();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('remembering which organization a user belongs to', () => {
  it('asks once, then again after a minute', async () => {
    st.control.mockResolvedValue([ROW]);
    expect((await findUserDirectoryEntry('u1'))?.orgId).toBe('org-1');
    await findUserDirectoryEntry('u1');
    expect(st.control).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_001);
    await findUserDirectoryEntry('u1');
    expect(st.control).toHaveBeenCalledTimes(2);
  });

  it('never keeps a miss or a failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    st.control.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('down')).mockResolvedValue([ROW]);
    expect(await findUserDirectoryEntry('u1')).toBeNull();
    expect(await findUserDirectoryEntry('u1')).toBeNull();
    expect((await findUserDirectoryEntry('u1'))?.orgId).toBe('org-1');
  });

  it('forgets a user who is changed or removed, and only that user', async () => {
    st.control.mockResolvedValue([ROW]);
    remember('userOrg:shared:u2', 'org-2');
    remember('userOrg:shared:u1', 'org-1');
    await findUserDirectoryEntry('u1');
    await recordUserInDirectory('u1', 'org-1', 'renamed');
    expect(recall('directory:u1')).toBeNull();
    expect(recall('userOrg:shared:u1')).toBeNull();
    remember('userOrg:shared:u1', 'org-1');
    await removeUserFromDirectory('u1');
    expect(recall('userOrg:shared:u1')).toBeNull();
    expect(recall('userOrg:shared:u2')).toBe('org-2');
    forgetUser('u2');
    expect(recall('userOrg:shared:u2')).toBeNull();
  });
});

describe("the main page's saved figures", () => {
  it('belong to one person, expire, and go at sign-out', async () => {
    const data = new Map<string, string>();
    vi.stubGlobal('window', {
      sessionStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) }
    });
    // Through the shell store, as on every page — not only when the main page is open.
    await import('../../lib/shellDataStore');
    const { readDashboardSnapshot, saveDashboardSnapshot } = await import('../../lib/dashboardSnapshot');
    const { clearFetchCache } = await import('../../lib/fetchCached');
    saveDashboardSnapshot('a', 'main', { kpis: 1 }, 1_000);
    expect(readDashboardSnapshot('a', 'main', 2_000)).toEqual({ kpis: 1 });
    expect(readDashboardSnapshot('a', 'health', 2_000)).toBeNull();
    expect(readDashboardSnapshot('b', 'main', 2_000)).toBeNull();
    expect(readDashboardSnapshot('a', 'main', 1_000 + 10 * 60_000)).toBeNull();
    saveDashboardSnapshot('a', 'main', null, 3_000);
    expect(readDashboardSnapshot('a', 'main', 3_000)).toBeNull();
    saveDashboardSnapshot('a', 'main', { kpis: 2 }, 4_000);
    clearFetchCache();
    expect(data.size).toBe(0);
  });
});

describe('reads shared by the requests of one page', () => {
  it('share one running read per organization and person, and keep nothing', async () => {
    const { pageRead } = await import('../../lib/pageRead');
    const { runAsOrg } = await import('../../lib/tenant/context');
    const load = vi.fn(async () => ['row']);
    const ask = (org: string, who: string) => runAsOrg(org, () => pageRead('demos', who, load));
    await Promise.all([ask('org-1', 'a'), ask('org-1', 'a')]);
    expect(load).toHaveBeenCalledTimes(1);
    await ask('org-1', 'a');
    expect(load).toHaveBeenCalledTimes(2);
    await Promise.all([ask('org-1', 'a'), ask('org-2', 'a'), ask('org-1', 'b')]);
    expect(load).toHaveBeenCalledTimes(5);
  });
});
