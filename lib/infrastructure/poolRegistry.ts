// Connection pools for dedicated databases (docs/enterprise-saas-audit.md
// §4.3). One model bundle (its own Sequelize + pool) per organization, keyed
// by organization AND configuration version so an edited configuration never
// reuses an old pool.
//
//   - LRU with a global connection budget: the sum of every bundle's pool max
//     stays under `connectionBudget`; the least recently used bundle is closed
//     to make room.
//   - Idle bundles are closed after `idleMs`.
//   - Circuit breaker: after `breakerThreshold` consecutive connection
//     failures an organization's database is refused for `breakerCooldownMs`
//     (fail closed, fast) instead of every request waiting for a timeout.
//
// Generic over the bundle so the policy is unit tested without a database.

export class DatabaseUnavailableError extends Error {
  readonly orgId: string;
  constructor(orgId: string, message: string) {
    super(message);
    this.name = 'DatabaseUnavailableError';
    this.orgId = orgId;
  }
}

export interface PoolKey {
  orgId: string;
  version: number;
  poolMax: number;
}

export interface Closable {
  close(): Promise<void>;
}

export interface RegistryOptions<B extends Closable, K extends PoolKey> {
  factory: (key: K, events: { onConnectFailure(): void; onConnectSuccess(): void }) => B;
  maxBundles?: number;
  connectionBudget?: number;
  idleMs?: number;
  breakerThreshold?: number;
  breakerCooldownMs?: number;
  now?: () => number;
  onClose?: (orgId: string, reason: string, err?: unknown) => void;
}

interface Entry<B> {
  orgId: string;
  version: number;
  poolMax: number;
  bundle: B;
  lastUsed: number;
}

interface Breaker {
  failures: number;
  openUntil: number;
}

export class PoolRegistry<B extends Closable, K extends PoolKey = PoolKey> {
  private readonly entries = new Map<string, Entry<B>>(); // insertion order = LRU order
  private readonly breakers = new Map<string, Breaker>();
  private readonly opts: Required<Omit<RegistryOptions<B, K>, 'onClose'>> & Pick<RegistryOptions<B, K>, 'onClose'>;

  constructor(options: RegistryOptions<B, K>) {
    this.opts = {
      maxBundles: 20,
      connectionBudget: 40,
      idleMs: 10 * 60_000,
      breakerThreshold: 3,
      breakerCooldownMs: 30_000,
      now: Date.now,
      ...options
    };
  }

  /** The bundle for this key, creating (and making room for) it when needed. Synchronous. */
  get(key: K): B {
    const now = this.opts.now();
    const breaker = this.breakers.get(key.orgId);
    if (breaker && breaker.openUntil > now) {
      throw new DatabaseUnavailableError(key.orgId, "This organization's database is temporarily unavailable. Try again shortly.");
    }
    const existing = this.entries.get(key.orgId);
    if (existing && existing.version === key.version) {
      existing.lastUsed = now;
      this.entries.delete(key.orgId);
      this.entries.set(key.orgId, existing);
      return existing.bundle;
    }
    if (existing) this.retire(key.orgId, 'configuration changed');

    const poolMax = Math.max(1, Math.min(key.poolMax, this.opts.connectionBudget));
    while (this.entries.size > 0 && (this.entries.size >= this.opts.maxBundles || this.connectionsInUse() + poolMax > this.opts.connectionBudget)) {
      const lru = this.entries.keys().next().value as string;
      this.retire(lru, 'evicted (budget)');
    }

    const orgId = key.orgId;
    const bundle = this.opts.factory({ ...key, poolMax }, {
      onConnectFailure: () => this.noteFailure(orgId),
      onConnectSuccess: () => this.noteSuccess(orgId)
    });
    this.entries.set(orgId, { orgId, version: key.version, poolMax, bundle, lastUsed: now });
    return bundle;
  }

  noteFailure(orgId: string): void {
    const b = this.breakers.get(orgId) ?? { failures: 0, openUntil: 0 };
    b.failures += 1;
    if (b.failures >= this.opts.breakerThreshold) {
      b.openUntil = this.opts.now() + this.opts.breakerCooldownMs;
      b.failures = 0;
      // A broken pool is not reused when the breaker closes again.
      this.retire(orgId, 'circuit open');
    }
    this.breakers.set(orgId, b);
  }

  noteSuccess(orgId: string): void {
    this.breakers.delete(orgId);
  }

  breakerOpen(orgId: string): boolean {
    return (this.breakers.get(orgId)?.openUntil ?? 0) > this.opts.now();
  }

  /** Closes bundles unused for idleMs. Returns how many were closed. */
  sweepIdle(): number {
    const cutoff = this.opts.now() - this.opts.idleMs;
    let closed = 0;
    for (const [orgId, entry] of [...this.entries]) {
      if (entry.lastUsed <= cutoff) {
        this.retire(orgId, 'idle');
        closed += 1;
      }
    }
    return closed;
  }

  /** Drops (and closes) one organization's bundle — configuration changed, disabled or rolled back. */
  retire(orgId: string, reason: string): void {
    const entry = this.entries.get(orgId);
    if (!entry) return;
    this.entries.delete(orgId);
    // Sequelize's close() drains: queries already running finish first.
    entry.bundle.close().then(
      () => this.opts.onClose?.(orgId, reason),
      (err) => this.opts.onClose?.(orgId, reason, err)
    );
  }

  /** Drops every bundle whose organization is no longer routed, or whose version changed. */
  reconcile(live: Map<string, { version: number }>): void {
    for (const [orgId, entry] of [...this.entries]) {
      const target = live.get(orgId);
      if (!target || target.version !== entry.version) this.retire(orgId, 'no longer routed');
    }
  }

  async closeAll(): Promise<void> {
    const all = [...this.entries.values()];
    this.entries.clear();
    await Promise.allSettled(all.map((e) => e.bundle.close()));
  }

  connectionsInUse(): number {
    let sum = 0;
    for (const e of this.entries.values()) sum += e.poolMax;
    return sum;
  }

  stats(): { orgId: string; version: number; poolMax: number; lastUsed: number }[] {
    return [...this.entries.values()].map(({ orgId, version, poolMax, lastUsed }) => ({ orgId, version, poolMax, lastUsed }));
  }
}
