import { createHash } from 'node:crypto';
import { sequelize } from '../db';
import { runUnscoped } from '../tenant/context';

// Rate limits and sign-in lockouts (docs/enterprise-saas-audit.md §20).
//
// RATE_LIMIT_STORE:
//   database (default) — counts live in platform_rate_limit_hits
//                        (migration 20261227100000), so they survive a
//                        restart and every app instance shares them.
//   memory             — counts live in this process only, as they used to:
//                        lost on restart and not shared between instances.
//                        For one-process development and the unit tests.
// Anything else is refused (fail closed), and so is a database error: an
// attempt that can't be counted is not let through.
//
// A slot is taken BEFORE the work it guards (the password or code check), in
// one locked step across every key. So parallel requests can't all slip past
// a "not locked yet" check: at most `max` are ever in flight or counted.
// The returned ticket can give its slot back (the attempt didn't count) or
// clear the keys' history (a success that resets the count).

export interface RateLimitRule {
  max: number;
  windowMs: number;
}

export interface RateLimitTicket {
  /** Gives back the slot this ticket took: the attempt doesn't count. */
  release(): Promise<void>;
  /** Forgets every counted attempt for this ticket's keys. */
  clear(): Promise<void>;
}

/** Rows older than this are deleted; no rule may use a longer window. */
export const MAX_WINDOW_MS = 24 * 60 * 60 * 1000;

export type RateLimitStore = 'database' | 'memory';

export function rateLimitStore(env: Record<string, string | undefined> = process.env): RateLimitStore {
  const v = (env.RATE_LIMIT_STORE ?? '').trim().toLowerCase();
  if (v === '' || v === 'database') return 'database';
  if (v === 'memory') return 'memory';
  throw new Error(`RATE_LIMIT_STORE must be "database" or "memory", not "${env.RATE_LIMIT_STORE}".`);
}

/** What the table stores for a key: its SHA-256, so no email or IP address is kept. */
export function rateLimitBucket(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

function checkRule(rule: RateLimitRule): void {
  if (!Number.isInteger(rule.max) || rule.max < 1) throw new Error('A rate limit needs a whole-number max of at least 1.');
  if (!(rule.windowMs > 0) || rule.windowMs > MAX_WINDOW_MS) throw new Error('A rate limit window must be between 1 ms and 24 hours.');
}

/**
 * Takes one slot on every key at once, or none: null when any key already
 * has `rule.max` attempts in the last `rule.windowMs`.
 */
export async function takeRateLimitSlots(keys: string[], rule: RateLimitRule, now = Date.now()): Promise<RateLimitTicket | null> {
  checkRule(rule);
  const unique = [...new Set(keys)].sort();
  if (!unique.length) throw new Error('A rate limit needs at least one key.');
  return rateLimitStore() === 'memory' ? memoryTake(unique, rule, now) : databaseTake(unique, rule, now);
}

/** Deletes attempts older than MAX_WINDOW_MS (the database store; memory trims itself). */
export async function pruneRateLimitHits(now = Date.now()): Promise<void> {
  if (rateLimitStore() !== 'database') return;
  await runUnscoped(() =>
    sequelize.query('DELETE FROM platform_rate_limit_hits WHERE hit_at < :before', { replacements: { before: new Date(now - MAX_WINDOW_MS) } })
  );
}

// ---------- database ----------

async function databaseTake(keys: string[], rule: RateLimitRule, now: number): Promise<RateLimitTicket | null> {
  const buckets = keys.map(rateLimitBucket).sort();
  const since = new Date(now - rule.windowMs);
  const ids = await runUnscoped(() =>
    sequelize.transaction(async (transaction) => {
      // One lock per bucket, always in the same order, held until commit: two
      // requests on the same key take turns, so neither can miss the other's row.
      for (const bucket of buckets) {
        await sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended(:bucket, 0))', { transaction, type: 'SELECT', replacements: { bucket } });
      }
      await sequelize.query('DELETE FROM platform_rate_limit_hits WHERE bucket IN (:buckets) AND hit_at <= :since', {
        transaction,
        replacements: { buckets, since }
      });
      const counts = (await sequelize.query(
        'SELECT bucket, count(*)::int AS n FROM platform_rate_limit_hits WHERE bucket IN (:buckets) AND hit_at > :since GROUP BY bucket',
        { transaction, type: 'SELECT', replacements: { buckets, since } }
      )) as { bucket: string; n: number | string }[];
      if (counts.some((c) => Number(c.n) >= rule.max)) return null;
      const rows = (await sequelize.query(
        'INSERT INTO platform_rate_limit_hits (bucket, hit_at) SELECT b, :at FROM unnest(ARRAY[:buckets]::text[]) AS b RETURNING id',
        { transaction, type: 'SELECT', replacements: { buckets, at: new Date(now) } }
      )) as { id: string | number }[];
      return rows.map((r) => String(r.id));
    })
  );
  if (!ids) return null;
  return {
    release: async () => {
      if (!ids.length) return;
      await runUnscoped(() => sequelize.query('DELETE FROM platform_rate_limit_hits WHERE id IN (:ids)', { replacements: { ids } }));
    },
    clear: async () => {
      await runUnscoped(() => sequelize.query('DELETE FROM platform_rate_limit_hits WHERE bucket IN (:buckets)', { replacements: { buckets } }));
    }
  };
}

// ---------- memory ----------

interface MemoryState {
  hits: Map<string, { id: number; at: number }[]>;
  nextId: number;
}

declare global {
  var __nantaRateLimits: MemoryState | undefined;
}

const memory = (): MemoryState => (globalThis.__nantaRateLimits ??= { hits: new Map(), nextId: 1 });

function memoryTake(keys: string[], rule: RateLimitRule, now: number): RateLimitTicket | null {
  const s = memory();
  const recent = keys.map((k) => {
    const list = (s.hits.get(k) ?? []).filter((h) => now - h.at < rule.windowMs);
    s.hits.set(k, list);
    return list;
  });
  if (recent.some((list) => list.length >= rule.max)) return null;
  const taken = keys.map((k, i) => {
    const hit = { id: s.nextId++, at: now };
    recent[i].push(hit);
    return { key: k, id: hit.id };
  });
  if (s.hits.size > 5000) {
    for (const [k, v] of s.hits) if (!v.some((h) => now - h.at < MAX_WINDOW_MS)) s.hits.delete(k);
  }
  return {
    release: async () => {
      for (const t of taken) {
        const list = s.hits.get(t.key);
        if (list) s.hits.set(t.key, list.filter((h) => h.id !== t.id));
      }
    },
    clear: async () => {
      for (const k of keys) s.hits.delete(k);
    }
  };
}

// ---------- pruning ----------

declare global {
  var __nantaRateLimitPrune: { timer: ReturnType<typeof setInterval> } | undefined;
}

/** Once per process: deletes old attempts every hour (instrumentation.ts). */
export function startRateLimitPrune(log: (message: string) => void = console.error): void {
  if (globalThis.__nantaRateLimitPrune) return;
  const tick = () => {
    pruneRateLimitHits().catch((error) => log(`[rate-limits] could not delete old attempts: ${error instanceof Error ? error.message : String(error)}`));
  };
  const timer = setInterval(tick, 60 * 60 * 1000);
  timer.unref?.();
  globalThis.__nantaRateLimitPrune = { timer };
}

export function __resetRateLimitsForTests(): void {
  globalThis.__nantaRateLimits = { hits: new Map(), nextId: 1 };
  if (globalThis.__nantaRateLimitPrune) clearInterval(globalThis.__nantaRateLimitPrune.timer);
  globalThis.__nantaRateLimitPrune = undefined;
}
