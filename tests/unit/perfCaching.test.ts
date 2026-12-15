import { describe, expect, it } from 'vitest';
import { cached, invalidateCache } from '../../lib/memoCache';
import { coalesce, inflightSize } from '../../lib/inflight';

const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

describe('memoCache.cached — shared reloads', () => {
  it('concurrent misses share one load', async () => {
    let calls = 0;
    const d = deferred<string>();
    const loader = () => { calls++; return d.promise; };
    const all = Promise.all([cached('t-share', 60_000, loader), cached('t-share', 60_000, loader), cached('t-share', 60_000, loader)]);
    d.resolve('v');
    expect(await all).toEqual(['v', 'v', 'v']);
    expect(calls).toBe(1);
    expect(await cached('t-share', 60_000, loader)).toBe('v');
    expect(calls).toBe(1);
  });

  it('a load started before an invalidation does not store its stale result', async () => {
    const d = deferred<string>();
    const first = cached('t-inv', 60_000, () => d.promise);
    invalidateCache('t-inv'); // a write happened while loading
    d.resolve('stale');
    expect(await first).toBe('stale'); // that caller still gets its answer…
    let calls = 0;
    expect(await cached('t-inv', 60_000, async () => { calls++; return 'fresh'; })).toBe('fresh'); // …but it was not cached
    expect(calls).toBe(1);
  });

  it('a failed load is not cached and the next caller retries', async () => {
    await expect(cached('t-fail', 60_000, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await cached('t-fail', 60_000, async () => 'ok')).toBe('ok');
  });
});

describe('inflight.coalesce — no reuse after settling', () => {
  it('shares only while in flight', async () => {
    let calls = 0;
    const d = deferred<number>();
    const a = coalesce('k', () => { calls++; return d.promise; });
    const b = coalesce('k', () => { calls++; return d.promise; });
    expect(inflightSize()).toBe(1);
    d.resolve(7);
    expect(await Promise.all([a, b])).toEqual([7, 7]);
    expect(calls).toBe(1);
    expect(inflightSize()).toBe(0);
    await coalesce('k', async () => { calls++; return 8; });
    expect(calls).toBe(2); // a later call loads again — nothing was cached
  });

  it('a rejection clears the entry', async () => {
    await expect(coalesce('bad', async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(inflightSize()).toBe(0);
  });
});
