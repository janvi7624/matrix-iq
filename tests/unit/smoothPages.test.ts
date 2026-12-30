import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearFetchCache } from '../../lib/fetchCached';
import { isApiWrite, withFetchDedupe } from '../../lib/fetchDedupe';
import { fetchList, forgetLists, lastList, listMark, rememberList } from '../../lib/listMemory';
import { outlineFor } from '../../lib/pageOutline';
import { OUTLINE_AFTER_MS, pageLoading, pendingPage } from '../../lib/pendingPage';

const ROOT = join(__dirname, '../..');
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  forgetLists();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the remembered list', () => {
  it('is kept per address for ten minutes, and the server is asked every time', async () => {
    const get = vi.fn(async () => json([1]));
    vi.stubGlobal('fetch', get);
    await fetchList('/api/x?page=1');
    await fetchList('/api/x?page=1');
    expect(get).toHaveBeenCalledTimes(2);
    expect(lastList('/api/x?page=1')).toEqual([1]);
    expect(lastList('/api/x?page=2')).toBeUndefined();
    vi.advanceTimersByTime(10 * 60_000 + 1);
    expect(lastList('/api/x?page=1')).toBeUndefined();
  });

  it('goes at sign-out, and an answer still on its way is not kept for the next person', () => {
    rememberList('/api/x', ['mine'], listMark());
    const mark = listMark();
    clearFetchCache();
    expect(lastList('/api/x')).toBeUndefined();
    rememberList('/api/x', ['mine'], mark);
    expect(lastList('/api/x')).toBeUndefined();
  });

  it('goes when the server refuses it', async () => {
    rememberList('/api/x', [1], listMark());
    vi.stubGlobal('fetch', async () => json({}, 403));
    await expect(fetchList('/api/x')).rejects.toThrow('403');
    expect(lastList('/api/x')).toBeUndefined();
  });

  it('goes when something is saved, including a list asked for during the save', async () => {
    let finish: (r: Response) => void = () => {};
    const send = withFetchDedupe((async () => new Promise<Response>((r) => (finish = r))) as unknown as typeof fetch);
    rememberList('/api/x', ['old'], listMark());
    const saving = send('/api/x/1', { method: 'PATCH', body: '{}' });
    expect(lastList('/api/x')).toBeUndefined();
    rememberList('/api/x', ['still old'], listMark());
    finish(json({}));
    await saving;
    expect(lastList('/api/x')).toBeUndefined();
  });

  it('stays through reads and background signals', () => {
    expect(isApiWrite('/api/leads', { method: 'POST' })).toBe(true);
    expect(isApiWrite('/api/leads/1', { method: 'delete' })).toBe(true);
    for (const [url, method] of [['/api/leads', 'GET'], ['/api/auth/heartbeat', 'POST'], ['/api/notifications', 'PATCH'], ['https://elsewhere.test/api/x', 'POST']]) expect(isApiWrite(url, { method }), url).toBe(false);
  });

  it('is never used for approvals or payments', () => {
    for (const f of ['ReimbursementView', 'AccountsPaymentsView', 'TravelScheduleView']) {
      const path = join(ROOT, 'components', `${f}.tsx`);
      if (existsSync(path)) expect(readFileSync(path, 'utf8'), f).not.toContain('listMemory');
    }
  });
});

describe('the outline shown while a page loads', () => {
  const menu = [
    { label: 'TMS', desc: 'All', href: '/tms' },
    { label: 'Projects', desc: 'Your projects', href: '/tms/projects?tab=1' },
    { label: 'Dashboard', desc: '', href: '/' }
  ];
  it('is named after the closest menu entry', () => {
    expect(outlineFor('/tms/projects', menu)).toEqual({ title: 'Projects', subtitle: 'Your projects', isRecord: false });
    expect(outlineFor('/tms/projects/12', menu)).toEqual({ title: 'Projects', subtitle: '', isRecord: true });
    expect(outlineFor('/tms/projectsextra', menu).title).toBe('TMS');
    expect(outlineFor('/somewhere', menu).title).toBe('');
  });

  it('appears only when the page takes a moment, and goes when it arrives', () => {
    const arrived = pageLoading('/leads');
    vi.advanceTimersByTime(OUTLINE_AFTER_MS - 1);
    expect(pendingPage()).toBeNull();
    arrived();
    vi.advanceTimersByTime(1000);
    expect(pendingPage()).toBeNull();

    const slow = pageLoading('/leads');
    vi.advanceTimersByTime(OUTLINE_AFTER_MS);
    expect(pendingPage()).toBe('/leads');
    slow();
    expect(pendingPage()).toBeNull();
  });

  it('follows the last click', () => {
    const first = pageLoading('/leads');
    vi.advanceTimersByTime(OUTLINE_AFTER_MS);
    const second = pageLoading('/projects');
    vi.advanceTimersByTime(OUTLINE_AFTER_MS);
    first();
    expect(pendingPage()).toBe('/projects');
    second();
    expect(pendingPage()).toBeNull();
  });

  it('is not done with loading.tsx, which holds a quick page back for 300 ms', () => {
    const found = readdirSync(join(ROOT, 'app')).filter((d) => existsSync(join(ROOT, 'app', d, 'loading.tsx')));
    expect(found).toEqual([]);
  });
});

describe('product pictures', () => {
  it('all exist', () => {
    const data = ['avCameraProducts', 'cableProducts', 'interactivePanelProducts', 'roboticsProducts'].flatMap((f) => ['lib/data', 'lib/data/builtin'].map((dir) => readFileSync(join(ROOT, dir, `${f}.ts`), 'utf8'))).join('\n');
    const files = [...new Set(data.match(/(av|robot)-assets\/[\w.-]+\.\w+/g))];
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter((f) => !existsSync(join(ROOT, 'public', f)))).toEqual([]);
  });
});
