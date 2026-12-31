// Temporary per-request timing (Step A of the performance work). Off unless
// PERF_TIMING=1. One JSON line per request on stdout:
//   total ms, auth ms, db ms (time with at least one query in flight), number
//   of queries, longest chain of one-after-another queries, rows, bytes sent.
// Queries are recorded as "<verb> <table>" only — never their text or values,
// because Sequelize writes values into the SQL. Addresses are recorded as their
// route only (lib/perfRoutes.ts): some, like share links, contain a live token.
import { AsyncLocalStorage } from 'node:async_hooks';
import http from 'node:http';
import { builtRoutes, safePerfId, safeRoute } from './perfRoutes';

type Span = [start: number, end: number];
interface Timing {
  db: Span[];
  auth: Span[];
  rows: number;
  shapes: Record<string, number>;
}
interface PgClient {
  query: (...args: unknown[]) => unknown;
}

declare global {
  var __mxPerf: AsyncLocalStorage<Timing> | undefined;
  var __mxPerfHttp: boolean | undefined;
  var __mxPerfPg: boolean | undefined;
}

export const perfTimingOn = () => process.env.PERF_TIMING === '1';
const store = () => (globalThis.__mxPerf ??= new AsyncLocalStorage<Timing>());

/** Time covered by the spans, and how many separate stretches they form. */
export function coverage(spans: Span[]): { ms: number; stretches: number } {
  let ms = 0;
  let stretches = 0;
  let end = -Infinity;
  for (const [s, e] of [...spans].sort((a, b) => a[0] - b[0])) {
    if (s > end) {
      stretches += 1;
      ms += e - s;
      end = e;
    } else if (e > end) {
      ms += e - end;
      end = e;
    }
  }
  return { ms, stretches };
}

/** The most queries that had to run one after another. */
export function longestChain(spans: Span[]): number {
  let count = 0;
  let end = -Infinity;
  for (const [s, e] of [...spans].sort((a, b) => a[1] - b[1])) {
    if (s >= end) {
      count += 1;
      end = e;
    }
  }
  return count;
}

export function shapeOf(sql: string): string {
  const verb = /^\s*(\w+)/.exec(sql)?.[1]?.toUpperCase() ?? '?';
  const table = /\b(?:FROM|INTO|UPDATE)\s+(?:"?\w+"?\.)?"?([A-Za-z_]\w*)"?/i.exec(sql)?.[1] ?? '';
  return `${verb} ${table}`.trim();
}

export function timeHttpRequests(): void {
  if (!perfTimingOn() || globalThis.__mxPerfHttp) return;
  globalThis.__mxPerfHttp = true;
  const routes = builtRoutes();
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (this: http.Server, event: string, ...args: unknown[]) {
    if (event !== 'request') return emit.apply(this, [event, ...args] as never);
    const [req, res] = args as [http.IncomingMessage, http.ServerResponse];
    const path = (req.url ?? '').split('?')[0];
    if (path.startsWith('/_next/static')) return emit.apply(this, [event, ...args] as never);
    const timing: Timing = { db: [], auth: [], rows: 0, shapes: {} };
    const start = performance.now();
    let first = 0;
    let bytes = 0;
    const count = (chunk: unknown) => {
      if (typeof chunk !== 'string' && !(chunk instanceof Uint8Array)) return;
      first ||= performance.now();
      bytes += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength;
    };
    const { write, end } = res;
    res.write = function (this: http.ServerResponse, ...a: unknown[]) {
      count(a[0]);
      return write.apply(this, a as never);
    } as never;
    res.end = function (this: http.ServerResponse, ...a: unknown[]) {
      count(a[0]);
      return end.apply(this, a as never);
    } as never;
    res.once('close', () => {
      const total = performance.now();
      const db = coverage(timing.db);
      console.log(
        `[perf] ${JSON.stringify({
          method: req.method,
          path: safeRoute(path, routes),
          status: res.statusCode,
          id: safePerfId(req.headers['x-perf-id']),
          ms: Math.round(total - start),
          firstByteMs: first ? Math.round(first - start) : null,
          authMs: Math.round(coverage(timing.auth).ms),
          dbMs: Math.round(db.ms),
          queries: timing.db.length,
          chain: longestChain(timing.db),
          rows: timing.rows,
          bytes,
          shapes: timing.shapes
        })}`
      );
    });
    return store().run(timing, () => emit.apply(this, [event, ...args] as never));
  } as never;
}

/** Patched on the driver, so BEGIN/COMMIT and raw queries are counted too. */
export function timeDatabase(pg: { Client: { prototype: PgClient } }): void {
  if (!perfTimingOn() || globalThis.__mxPerfPg) return;
  globalThis.__mxPerfPg = true;
  const query = pg.Client.prototype.query;
  pg.Client.prototype.query = function (this: PgClient, ...args: unknown[]) {
    const timing = store().getStore();
    if (!timing) return query.apply(this, args);
    const sql = typeof args[0] === 'string' ? args[0] : ((args[0] as { text?: string })?.text ?? '');
    const shape = shapeOf(sql);
    const start = performance.now();
    const done = (result: unknown) => {
      timing.db.push([start, performance.now()]);
      timing.shapes[shape] = (timing.shapes[shape] ?? 0) + 1;
      const rows = (Array.isArray(result) ? result : [result]) as ({ rows?: unknown[] } | undefined)[];
      timing.rows += rows.reduce((n, r) => n + (r?.rows?.length ?? 0), 0);
    };
    const last = args.length - 1;
    const callback = args[last];
    if (typeof callback === 'function') {
      args[last] = (error: unknown, result: unknown) => {
        done(result);
        (callback as (e: unknown, r: unknown) => void)(error, result);
      };
      return query.apply(this, args);
    }
    const out = query.apply(this, args);
    if (out instanceof Promise) out.then(done, () => done(undefined));
    return out;
  };
}
