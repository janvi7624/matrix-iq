import { createHmac, timingSafeEqual } from 'node:crypto';
import { ORG_HEADER, ORG_HEADER_PURPOSE, ORG_SIGNATURE_HEADER } from '../tenant/orgHeader';

// Reads the organization proxy.ts set for this request, SYNCHRONOUSLY, for
// the database router (a Sequelize call can't await to find out which
// database it belongs to).
//
// Next 16 has no synchronous headers() API; the request's headers live in
// Next's own work-unit AsyncLocalStorage (a process-global instance). This
// relies on that internal module — tests/unit/databaseRouter.test.ts pins its
// shape so a Next upgrade that changes it fails a test instead of silently
// routing every request to the shared database.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface HeaderBag {
  get(name: string): string | null;
}
interface WorkUnitStorage {
  getStore(): { type?: string; headers?: HeaderBag } | undefined;
}

let storage: WorkUnitStorage | null | undefined;

function workUnitStorage(): WorkUnitStorage | null {
  if (storage === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      storage = require('next/dist/server/app-render/work-unit-async-storage.external').workUnitAsyncStorage ?? null;
    } catch {
      storage = null;
    }
  }
  return storage ?? null;
}

/** Signature check, constant time. Pure. */
export function verifyOrgSignature(orgId: string, signature: string, secret: string): boolean {
  const expected = createHmac('sha256', secret).update(ORG_HEADER_PURPOSE + orgId).digest();
  const given = /^[0-9a-f]{64}$/i.test(signature) ? Buffer.from(signature, 'hex') : null;
  return !!given && given.length === expected.length && timingSafeEqual(given, expected);
}

/** The org id from a header bag, or null unless well-formed AND correctly signed. Pure. */
export function trustedOrgFromHeaders(headers: HeaderBag | undefined, secret: string | undefined): string | null {
  if (!headers || !secret) return null;
  const orgId = headers.get(ORG_HEADER);
  const signature = headers.get(ORG_SIGNATURE_HEADER);
  if (!orgId || !signature || !UUID_RE.test(orgId)) return null;
  return verifyOrgSignature(orgId, signature, secret) ? orgId : null;
}

/** The verified organization of the request being handled, or null (no request, no session, bad signature). */
export function trustedRequestOrgId(): string | null {
  const store = workUnitStorage()?.getStore();
  if (!store || store.type !== 'request') return null;
  return trustedOrgFromHeaders(store.headers, process.env.ADMIN_SESSION_SECRET);
}
