import { createHash } from 'node:crypto';

// The hash chain of platform_audit_logs (migration 20261224100000,
// docs/enterprise-saas-audit.md §17). Pure apart from SHA-256; server only.
//
// Each row's hash covers its sequence number, the previous row's hash, and
// everything it records. Verifying recomputes every hash in order: an edited
// row, a removed row (a gap in seq) or a reordered row shows as the first
// break. What the chain cannot show on its own is the newest rows being cut
// off the end — so the verification result reports the head (last seq and
// hash) for anyone who wants to keep a copy outside the database.

export const AUDIT_HASH_VERSION = 'platform-audit-v1';

export interface AuditContent {
  at: string;
  actorId: string | null;
  actorEmail: string;
  organizationId: string | null;
  action: string;
  details: unknown;
  ip: string;
}

/** JSON with object keys sorted at every level — jsonb reorders keys, so the hash can't depend on order. Pure. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

/** What details become once stored as jsonb and read back (undefined dropped, Dates as strings). Pure. */
export function storedDetails(details: unknown): unknown {
  return JSON.parse(JSON.stringify(details ?? {}));
}

/** An ISO timestamp to the millisecond, from a Date or a string. Pure. */
export function auditTime(at: Date | string): string {
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) throw new Error('Invalid audit timestamp');
  return d.toISOString();
}

export function auditHash(seq: number, prevHash: string, row: AuditContent): string {
  const material = JSON.stringify([
    AUDIT_HASH_VERSION,
    seq,
    prevHash,
    auditTime(row.at),
    row.actorId ?? '',
    row.actorEmail,
    row.organizationId ?? '',
    row.action,
    canonicalJson(storedDetails(row.details)),
    row.ip ?? ''
  ]);
  return createHash('sha256').update(material, 'utf8').digest('hex');
}

export interface ChainedRow extends AuditContent {
  seq: number;
  prevHash: string;
  hash: string;
}

export interface ChainVerification {
  ok: boolean;
  checked: number;
  head: { seq: number; hash: string } | null;
  /** The first row where the chain doesn't hold, and why. */
  firstBreak: { seq: number; reason: string } | null;
}

/**
 * Checks rows in seq order, continuing from `from` (the last verified row of
 * an earlier batch, or null at the start). Pure.
 */
export function verifyChain(rows: ChainedRow[], from: { seq: number; hash: string } | null = null): ChainVerification {
  let prev = from;
  let checked = 0;
  for (const row of rows) {
    const expectedSeq = prev ? prev.seq + 1 : 1;
    const expectedPrev = prev ? prev.hash : '';
    const fail = (reason: string): ChainVerification => ({ ok: false, checked, head: prev, firstBreak: { seq: row.seq, reason } });
    if (row.seq !== expectedSeq) return fail(row.seq > expectedSeq ? `rows ${expectedSeq}–${row.seq - 1} are missing` : `row ${row.seq} is out of order`);
    if (row.prevHash !== expectedPrev) return fail('does not link to the row before it');
    let recomputed: string;
    try {
      recomputed = auditHash(row.seq, row.prevHash, row);
    } catch {
      return fail('has an unreadable timestamp');
    }
    if (recomputed !== row.hash) return fail('its content no longer matches its hash (edited)');
    checked++;
    prev = { seq: row.seq, hash: row.hash };
  }
  return { ok: true, checked, head: prev, firstBreak: null };
}
