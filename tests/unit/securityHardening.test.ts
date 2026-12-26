import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { auditHash, canonicalJson, verifyChain, type ChainedRow } from '../../lib/platform/auditChain';
import { totpAt } from '../../lib/platform/totp';

// Phase 9 — platform security hardening (docs/enterprise-saas-audit.md §17):
// tamper-evident audit log, step-up confirmation, session revocation, TLS
// verification of the shared database, Content-Security-Policy.

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OWNER = '11111111-1111-4111-8111-111111111111';
const SECRET = 'phase9-platform-secret';
process.env.PLATFORM_SESSION_SECRET = SECRET;

/* ----------------------------- fakes ----------------------------- */

const st = vi.hoisted(() => ({
  audit: [] as Record<string, unknown>[],
  legacy: 1,
  lockTaken: 0,
  user: null as Record<string, unknown> | null,
  viewer: null as Record<string, unknown> | null,
  passwordOk: true,
  storeCalls: [] as string[],
  teamSql: [] as string[],
  /** Extra columns for the platform user row (e.g. sessions_revoked_at); the second member for team changes. */
  userRow: {} as Record<string, unknown>,
  teammate: null as Record<string, unknown> | null,
  /** platform_users.totp_last_step per user, enforced like the real conditional UPDATE. */
  lastSteps: {} as Record<string, number>,
  claimSql: ''
}));

vi.mock('../../lib/db', () => ({
  isUuid: (v: string) => /^[0-9a-f-]{36}$/i.test(v),
  db: {},
  sequelize: {
    transaction: async (fn: (t: object) => unknown) => fn({}),
    query: async (sql: string, opts: { replacements?: Record<string, unknown> } = {}) => {
      const r = opts.replacements ?? {};
      if (sql.includes('pg_advisory_xact_lock')) {
        st.lockTaken++;
        return [];
      }
      if (sql.startsWith('SELECT hash FROM platform_audit_logs WHERE seq = :seq')) {
        return st.audit.filter((a) => Number(a.seq) === Number(r.seq)).map((a) => ({ hash: a.hash }));
      }
      if (sql.startsWith('SELECT seq, hash FROM platform_audit_logs')) {
        const last = [...st.audit].sort((a, b) => Number(b.seq) - Number(a.seq))[0];
        return last ? [{ seq: String(last.seq), hash: last.hash }] : [];
      }
      if (sql.startsWith('INSERT INTO platform_audit_logs')) {
        // Stored like Postgres would: a timestamptz comes back as a Date, jsonb with its keys reordered.
        const details = JSON.parse(String(r.details));
        const reordered = Object.fromEntries(Object.entries(details).reverse());
        st.audit.push({ ...r, at: new Date(String(r.at)), details: reordered, prev_hash: r.prevHash, actor_id: r.actorId, actor_email: r.actorEmail, organization_id: r.organizationId });
        return [];
      }
      if (sql.includes('COUNT(*)::bigint AS n FROM platform_audit_logs WHERE seq IS NULL')) return [{ n: String(st.legacy) }];
      if (sql.includes('FROM platform_audit_logs') && sql.includes('seq > :after')) {
        return st.audit.filter((a) => Number(a.seq) > Number(r.after)).sort((a, b) => Number(a.seq) - Number(b.seq)).slice(0, Number(r.batch));
      }
      if (sql.includes('SET totp_last_step = :step')) {
        st.claimSql = sql;
        const prev = st.lastSteps[String(r.id)];
        if (prev !== undefined && prev >= Number(r.step)) return [];
        st.lastSteps[String(r.id)] = Number(r.step);
        return [{ id: r.id }];
      }
      if (sql.startsWith('UPDATE platform_users')) {
        st.teamSql.push(sql);
        return [{ id: r.id }];
      }
      if (sql.includes('FROM organizations o')) return [{ id: ORG, slug: 'acme', name: 'Acme', status: 'active', profile: {} }];
      if (sql.includes('FROM platform_users')) {
        const owner = { id: OWNER, platform_role: 'owner', status: 'active', email: 'o@x', name: 'O', last_login_at: null, totp_enabled: true, ...st.userRow };
        return st.teammate ? [owner, st.teammate] : [owner];
      }
      throw new Error(`unexpected SQL: ${sql.slice(0, 90)}`);
    }
  }
}));

const store = await import('../../lib/platform/store');

beforeEach(() => {
  st.audit = [];
  st.legacy = 1;
  st.lockTaken = 0;
  st.teamSql = [];
});

/* ----------------------------- audit chain ----------------------------- */

const row = (seq: number, prevHash: string, over: Partial<ChainedRow> = {}): ChainedRow => {
  const content = { at: '2026-12-17T10:00:00.000Z', actorId: OWNER, actorEmail: 'o@x', organizationId: ORG, action: `action ${seq}`, details: { a: 1, b: [1, 2] }, ip: '1.2.3.4', ...over };
  return { ...content, seq, prevHash, hash: auditHash(seq, prevHash, content) };
};
function chain(n: number): ChainedRow[] {
  const out: ChainedRow[] = [];
  for (let i = 1; i <= n; i++) out.push(row(i, out[i - 2]?.hash ?? ''));
  return out;
}

describe('audit hash chain', () => {
  it('canonical JSON ignores key order (jsonb reorders keys) but not values', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 1, e: 2 }] } })).toBe(canonicalJson({ a: { c: [3, { e: 2, f: 1 }], d: 2 }, b: 1 }));
    expect(canonicalJson({ a: 1 })).not.toBe(canonicalJson({ a: '1' }));
  });

  it('every recorded field is covered by the hash', () => {
    const base = row(1, '');
    for (const change of [{ at: '2026-12-17T10:00:00.001Z' }, { actorId: null }, { actorEmail: 'x@x' }, { organizationId: null }, { action: 'other' }, { details: { a: 2, b: [1, 2] } }, { ip: '9.9.9.9' }]) {
      expect(row(1, '', change).hash, JSON.stringify(change)).not.toBe(base.hash);
    }
    expect(auditHash(2, '', base)).not.toBe(base.hash);
    expect(auditHash(1, 'x', base)).not.toBe(base.hash);
  });

  it('an intact chain verifies, also across batches', () => {
    const rows = chain(5);
    expect(verifyChain(rows)).toMatchObject({ ok: true, checked: 5, head: { seq: 5, hash: rows[4].hash } });
    const first = verifyChain(rows.slice(0, 2));
    expect(verifyChain(rows.slice(2), first.head)).toMatchObject({ ok: true, checked: 3 });
  });

  it('an edited, removed, reordered or relinked row is the first break', () => {
    const rows = chain(5);
    expect(verifyChain([...rows.slice(0, 2), { ...rows[2], action: 'edited' }, ...rows.slice(3)]).firstBreak).toEqual({ seq: 3, reason: expect.stringMatching(/edited/) });
    expect(verifyChain([...rows.slice(0, 2), ...rows.slice(3)]).firstBreak).toEqual({ seq: 4, reason: 'rows 3–3 are missing' });
    expect(verifyChain([rows[0], rows[2], rows[1]]).firstBreak?.seq).toBe(3);
    // Rebuilt from row 3 onward with correct hashes, but not linked to row 2.
    const forged = row(3, 'f'.repeat(64));
    expect(verifyChain([rows[0], rows[1], forged]).firstBreak).toEqual({ seq: 3, reason: 'does not link to the row before it' });
    expect(verifyChain([{ ...rows[0], seq: 0 }]).ok).toBe(false);
  });
});

describe('audit writer and verifier', () => {
  it('chains every entry under a lock, and the stored log verifies', async () => {
    await store.logPlatformAction({ actorId: OWNER, actorEmail: 'o@x', action: 'one', organizationId: ORG, details: { z: 1, a: { y: 2, x: undefined } }, ip: '1.1.1.1' });
    await store.logPlatformAction({ actorId: null, actorEmail: 'org user u', action: 'two' });
    await store.logPlatformAction({ actorId: OWNER, actorEmail: 'o@x', action: 'three', details: { when: new Date('2026-01-01T00:00:00Z') } });
    expect(st.lockTaken).toBe(3);
    expect(st.audit.map((a) => [a.seq, typeof a.hash])).toEqual([[1, 'string'], [2, 'string'], [3, 'string']]);
    expect(st.audit[1].prev_hash).toBe(st.audit[0].hash);
    expect(await store.verifyPlatformAudit()).toMatchObject({ ok: true, checked: 3, unchained: 1, head: { seq: 3 } });
    // Small batches give the same answer.
    expect(await store.verifyPlatformAudit(2)).toMatchObject({ ok: true, checked: 3 });
  });

  it('a row changed in the database (trigger bypassed) is found', async () => {
    for (const a of ['one', 'two', 'three']) await store.logPlatformAction({ actorId: OWNER, actorEmail: 'o@x', action: a, details: { n: a } });
    (st.audit[1] as { details: unknown }).details = { n: 'TWO' };
    expect(await store.verifyPlatformAudit()).toMatchObject({ ok: false, checked: 1, firstBreak: { seq: 2 } });
  });

  it('a removed row is found', async () => {
    for (const a of ['one', 'two', 'three']) await store.logPlatformAction({ actorId: OWNER, actorEmail: 'o@x', action: a });
    st.audit.splice(1, 1);
    expect((await store.verifyPlatformAudit()).firstBreak).toEqual({ seq: 3, reason: 'rows 2–2 are missing' });
  });

  it('the migration makes the table append-only and drops the foreign keys that would rewrite it', async () => {
    const sql: string[] = [];
    const migration = (await import('../../db/migrations/20261224100000-platform-audit-chain.js')).default as { up: (qi: unknown) => Promise<void> };
    await migration.up({ sequelize: { query: async (s: string) => void sql.push(s) } });
    const all = sql.join('\n');
    expect(all).toMatch(/BEFORE UPDATE OR DELETE ON platform_audit_logs/);
    expect(all).toMatch(/BEFORE TRUNCATE ON platform_audit_logs/);
    expect(all).toMatch(/RAISE EXCEPTION/);
    expect(all).toMatch(/contype = 'f'[\s\S]*DROP CONSTRAINT/);
  });
});

/* ----------------------------- step-up ----------------------------- */

const stepUp = await import('../../lib/platform/stepUp');

describe('step-up tokens', () => {
  const viewer = { id: OWNER, sessionsRevokedAt: null };
  it('valid for its own person, for ten minutes', () => {
    const now = Date.now();
    const token = stepUp.createStepUpToken(OWNER, now);
    expect(stepUp.hasStepUp(token, viewer, now + 60_000)).toBe(true);
    expect(stepUp.hasStepUp(token, viewer, now + stepUp.STEP_UP_TTL_MS + 1)).toBe(false);
    expect(stepUp.hasStepUp(token, { id: 'someone-else', sessionsRevokedAt: null }, now)).toBe(false);
  });

  it('refuses tampering, other secrets and a platform session token', async () => {
    const token = stepUp.createStepUpToken(OWNER);
    const [body, sig] = token.split('.');
    const other = Buffer.from(JSON.stringify({ sub: OWNER, iat: Date.now(), exp: Date.now() + 9e9 })).toString('base64url');
    expect(stepUp.verifyStepUpToken(`${other}.${sig}`)).toBeNull();
    expect(stepUp.verifyStepUpToken(`${body}.x${sig}`)).toBeNull();
    const { createPlatformToken } = await import('../../lib/platform/session');
    expect(stepUp.verifyStepUpToken(await createPlatformToken({ id: OWNER, email: 'o@x', role: 'owner' }, 'full'))).toBeNull();
    process.env.PLATFORM_SESSION_SECRET = 'another';
    expect(stepUp.verifyStepUpToken(token)).toBeNull();
    process.env.PLATFORM_SESSION_SECRET = SECRET;
  });

  it('ends with a session revocation', () => {
    const now = Date.now();
    const token = stepUp.createStepUpToken(OWNER, now - 1000);
    expect(stepUp.hasStepUp(token, { id: OWNER, sessionsRevokedAt: now - 500 }, now)).toBe(false);
    expect(stepUp.hasStepUp(token, { id: OWNER, sessionsRevokedAt: now - 5000 }, now)).toBe(true);
  });

  it('without two-factor asks for the password (or, with PLATFORM_MFA=required, to enroll); with it, for a code', async () => {
    const req = new NextRequest('http://localhost/api/x', { method: 'POST' });
    const before = process.env.PLATFORM_MFA;
    delete process.env.PLATFORM_MFA;
    const pw = stepUp.requireStepUp(req, { id: OWNER, email: 'o@x', name: 'O', role: 'owner', mfaEnabled: false });
    expect(pw?.status).toBe(403);
    expect(await pw?.json()).toMatchObject({ stepUp: 'password' });
    process.env.PLATFORM_MFA = 'required';
    const enroll = stepUp.requireStepUp(req, { id: OWNER, email: 'o@x', name: 'O', role: 'owner', mfaEnabled: false });
    expect(enroll?.status).toBe(403);
    expect(await enroll?.json()).toMatchObject({ stepUp: 'enroll' });
    if (before === undefined) delete process.env.PLATFORM_MFA;
    else process.env.PLATFORM_MFA = before;
    const code = stepUp.requireStepUp(req, { id: OWNER, email: 'o@x', name: 'O', role: 'owner', mfaEnabled: true });
    expect(await code?.json()).toMatchObject({ stepUp: 'required' });
    const ok = new NextRequest('http://localhost/api/x', { method: 'POST', headers: { cookie: `${stepUp.STEP_UP_COOKIE}=${stepUp.createStepUpToken(OWNER)}` } });
    expect(stepUp.requireStepUp(ok, { id: OWNER, email: 'o@x', name: 'O', role: 'owner', mfaEnabled: true })).toBeNull();
  });
});

describe('session revocation', () => {
  it('a token issued before the revocation is refused; none recorded refuses nothing', async () => {
    const { issuedBeforeRevocation } = await import('../../lib/platform/viewer');
    expect(issuedBeforeRevocation(1000, null)).toBe(false);
    expect(issuedBeforeRevocation(1000, new Date(2000))).toBe(true);
    expect(issuedBeforeRevocation(3000, new Date(2000).toISOString())).toBe(false);
    // Tokens from before Phase 9 carry no iat: ended by any revocation.
    expect(issuedBeforeRevocation(undefined, 1)).toBe(true);
    expect(issuedBeforeRevocation(5000, 'not a date')).toBe(true);
  });

  it('an owner changing a person’s role, status, password or two-factor ends their sessions', async () => {
    const team = await import('../../lib/platform/team');
    const MATE = '22222222-2222-4222-8222-222222222222';
    st.teammate = { id: MATE, platform_role: 'support', status: 'active', email: 'm@x', name: 'M', totp_enabled: false };
    st.teamSql = [];
    try {
      await team.updateTeamMember(OWNER, MATE, { role: 'admin' });
      await team.updateTeamMember(OWNER, MATE, { status: 'inactive' });
      await team.resetTeamPassword(MATE);
      await team.resetTeamTwoFactor(MATE);
    } finally {
      st.teammate = null;
    }
    expect(st.teamSql).toHaveLength(4);
    for (const sql of st.teamSql) expect(sql).toMatch(/sessions_revoked_at = NOW\(\)/);
  });

  it('a signed, unexpired full session issued before the revocation is refused by the viewer check', async () => {
    const { createPlatformToken, PLATFORM_COOKIE } = await import('../../lib/platform/session');
    // The route tests below mock getPlatformViewer file-wide; this one needs the real check.
    const { getPlatformViewer } = await vi.importActual<typeof import('../../lib/platform/viewer')>('../../lib/platform/viewer');
    const issued = Date.now() - 60_000;
    const token = await createPlatformToken({ id: OWNER, email: 'o@x', role: 'owner' }, 'full', issued);
    const request = new NextRequest('https://app.test/api/platform/team', { headers: { cookie: `${PLATFORM_COOKIE}=${token}` } });
    try {
      st.userRow = { sessions_revoked_at: null };
      expect(await getPlatformViewer(request)).toMatchObject({ id: OWNER, sessionsRevokedAt: null });
      st.userRow = { sessions_revoked_at: new Date(issued + 1000) };
      expect(await getPlatformViewer(request)).toBeNull();
      st.userRow = { sessions_revoked_at: new Date(issued - 1000) };
      expect(await getPlatformViewer(request)).toMatchObject({ id: OWNER });
    } finally {
      st.userRow = {};
    }
  });

  it('an organization user’s sessions end on a role change or an admin password reset', async () => {
    const { sessionEndingChange } = await import('../../lib/userStore');
    expect(sessionEndingChange({ role: 'admin' }, 'sales')).toBe(true);
    expect(sessionEndingChange({ role: 'sales' }, 'sales')).toBe(false);
    expect(sessionEndingChange({ password: 'NewPass#1', passwordChangeInitiatedBy: 'admin' }, 'sales')).toBe(true);
    // Self-service: the change-password route bumps the epoch and re-issues the user's own session.
    expect(sessionEndingChange({ password: 'NewPass#1', passwordChangeInitiatedBy: 'self' }, 'sales')).toBe(false);
    expect(sessionEndingChange({}, 'sales')).toBe(false);
  }, 30_000);
});

/* ----------------------------- TLS (S6) ----------------------------- */

describe('shared database TLS', async () => {
  const { sharedSslOptions } = await import('../../db/config/ssl.js');
  const remote = 'postgres://u:p@db.example.com:6543/postgres';

  it('keeps the old behaviour by default: none locally, encrypted-unverified remotely', () => {
    expect(sharedSslOptions({}, 'postgres://u:p@localhost:5432/x')).toEqual({ mode: 'disable', ssl: false });
    expect(sharedSslOptions({}, remote)).toEqual({ mode: 'require', ssl: { require: true, rejectUnauthorized: false } });
  });

  it('verify-full checks the certificate and host name, with a PEM or a file', () => {
    const pem = '-----BEGIN CERTIFICATE-----\\nMIIB\\n-----END CERTIFICATE-----';
    expect(sharedSslOptions({ DATABASE_SSL_MODE: 'verify-full', DATABASE_SSL_CA: pem }, remote).ssl).toEqual({
      require: true, rejectUnauthorized: true, servername: 'db.example.com', ca: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----'
    });
    const dir = mkdtempSync(join(tmpdir(), 'ca-'));
    writeFileSync(join(dir, 'ca.pem'), 'FILE-CA');
    expect(sharedSslOptions({ DATABASE_SSL_MODE: 'verify-full', DATABASE_SSL_CA: join(dir, 'ca.pem') }, remote).ssl).toMatchObject({ rejectUnauthorized: true, ca: 'FILE-CA' });
    expect(sharedSslOptions({ DATABASE_SSL_MODE: 'VERIFY-FULL' }, remote).ssl).toEqual({ require: true, rejectUnauthorized: true, servername: 'db.example.com' });
  });

  it('refuses an unknown mode or an unreadable CA rather than guessing', () => {
    expect(() => sharedSslOptions({ DATABASE_SSL_MODE: 'prefer' }, remote)).toThrow(/DATABASE_SSL_MODE/);
    expect(() => sharedSslOptions({ DATABASE_SSL_MODE: 'verify-full', DATABASE_SSL_CA: 'C:/nowhere/ca.pem' }, remote)).toThrow(/DATABASE_SSL_CA/);
  });
});

/* ----------------------------- CSP (S11) ----------------------------- */

describe('Content-Security-Policy', async () => {
  const { cspHeaders } = await import('../../lib/security/contentSecurityPolicy.js');
  const { summarizeCspReport } = await import('../../lib/security/cspReport');
  const get = (h: { key: string; value: string }[], key: string) => h.find((x) => x.key === key)?.value;

  it('default: the baseline is enforced and the full policy only reported', () => {
    const h = cspHeaders({ NODE_ENV: 'production' });
    expect(get(h, 'Content-Security-Policy')).toBe("object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
    const report = get(h, 'Content-Security-Policy-Report-Only')!;
    expect(report).toMatch(/default-src 'self'/);
    expect(report).toMatch(/report-uri \/api\/public\/csp-report/);
    expect(report).not.toMatch(/unsafe-eval/);
  });

  it('enforce sends the full policy as the enforced one; off keeps the baseline', () => {
    const h = cspHeaders({ NODE_ENV: 'production', CSP_MODE: 'enforce' });
    expect(h).toHaveLength(1);
    expect(get(h, 'Content-Security-Policy')).toMatch(/script-src 'self' 'unsafe-inline';.*connect-src 'self';.*frame-ancestors 'none'/);
    expect(cspHeaders({ CSP_MODE: 'off' })).toEqual([{ key: 'Content-Security-Policy', value: "object-src 'none'; base-uri 'self'; frame-ancestors 'none'" }]);
    expect(get(cspHeaders({ NODE_ENV: 'development', CSP_MODE: 'enforce' }), 'Content-Security-Policy')).toMatch(/unsafe-eval/);
    expect(() => cspHeaders({ CSP_MODE: 'strict' })).toThrow(/CSP_MODE/);
  });

  it('next.config.ts sends them on every response', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('next.config.ts', 'utf8')).toMatch(/\.\.\.cspHeaders\(process\.env\)/);
  });

  it('violation reports are reduced to directive, origin and path — never a query string', () => {
    const legacy = JSON.stringify({ 'csp-report': { 'document-uri': 'https://app.example.com/leads?token=SECRET123', 'violated-directive': 'script-src-elem', 'blocked-uri': 'https://evil.example/x.js?k=SECRET456' } });
    expect(summarizeCspReport(legacy)).toEqual(['report script-src-elem blocked=https://evil.example page=/leads']);
    const modern = JSON.stringify([{ type: 'csp-violation', body: { documentURL: 'https://app.example.com/a', effectiveDirective: 'img-src', blockedURL: 'data:image/png;base64,AAAA', disposition: 'enforce' } }]);
    expect(summarizeCspReport(modern)).toEqual(['enforce img-src blocked=data page=/a']);
    expect(summarizeCspReport('not json')).toEqual([]);
    expect(summarizeCspReport(JSON.stringify(Array(50).fill({ body: {} })))).toHaveLength(10);
  });
});

/* ------------------- sensitive routes require step-up ------------------- */

vi.mock('../../lib/platform/viewer', async (orig) => ({
  ...(await orig<typeof import('../../lib/platform/viewer')>()),
  getPlatformViewer: async () => st.viewer,
  getPlatformViewerFromCookies: async () => st.viewer
}));
vi.mock('../../lib/infrastructure/changeRequestStore', () => ({
  getChangeRequest: async () => ({ id: 'r', kind: 'database', status: 'submitted' }),
  approveChangeRequest: vi.fn(async () => {
    throw new Error('must not be reached without step-up');
  })
}));

describe('sensitive Platform actions need a fresh code', () => {
  const ID = ORG;
  const MIG = '22222222-2222-4222-8222-222222222222';
  const routes: [string, string, () => Promise<Record<string, (r: NextRequest, c: unknown) => Promise<Response>>>, unknown][] = [
    ['PUT', 'database configuration', () => import('../../app/api/platform/organizations/[id]/infrastructure/database/route'), { id: ID }],
    ['POST', 'database disable', () => import('../../app/api/platform/organizations/[id]/infrastructure/database/disable/route'), { id: ID }],
    ['PUT', 'storage configuration', () => import('../../app/api/platform/organizations/[id]/infrastructure/storage/route'), { id: ID }],
    ['POST', 'storage activation', () => import('../../app/api/platform/organizations/[id]/infrastructure/storage/activate/route'), { id: ID }],
    ['POST', 'storage disable', () => import('../../app/api/platform/organizations/[id]/infrastructure/storage/disable/route'), { id: ID }],
    ['POST', 'migration start', () => import('../../app/api/platform/organizations/[id]/infrastructure/migration/route'), { id: ID }],
    ['POST', 'migration cut-over / rollback / abort', () => import('../../app/api/platform/organizations/[id]/infrastructure/migration/[migrationId]/route'), { id: ID, migrationId: MIG }],
    ['POST', 'infrastructure request approval', () => import('../../app/api/platform/organizations/[id]/infrastructure/requests/[requestId]/route'), { id: ID, requestId: MIG }],
    ['POST', 'adding a Platform team member', () => import('../../app/api/platform/team/route'), {}],
    ['PATCH', 'changing a Platform team member', () => import('../../app/api/platform/team/[id]/route'), { id: OWNER }]
  ];

  afterEach(() => {
    st.viewer = null;
  });

  for (const [method, what, load, params] of routes) {
    it(`${what} (${method})`, async () => {
      st.viewer = { id: OWNER, email: 'o@x', name: 'O', role: 'owner', mfaEnabled: true, sessionsRevokedAt: null };
      const mod = await load();
      const body = what.includes('approval') ? { action: 'approve' } : what.includes('cut-over') ? { action: 'cutover' } : { role: 'admin' };
      const req = new NextRequest('http://localhost/api/platform/x', { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
      const res = await mod[method](req, { params: Promise.resolve(params) });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ stepUp: 'required' });
    });
  }

  it('platformRoute lets a request with a current step-up through', async () => {
    st.viewer = { id: OWNER, email: 'o@x', name: 'O', role: 'owner', mfaEnabled: true, sessionsRevokedAt: null };
    const { platformRoute } = await import('../../lib/platform/routeAuth');
    const req = new NextRequest('http://localhost/api/x', { headers: { cookie: `${stepUp.STEP_UP_COOKIE}=${stepUp.createStepUpToken(OWNER)}` } });
    const auth = await platformRoute(req, 'manageInfrastructure', { stepUp: true });
    expect(auth).not.toBeInstanceOf(NextResponse);
    // And the permission is still checked first.
    st.viewer = { ...st.viewer, role: 'support' };
    expect(((await platformRoute(req, 'manageInfrastructure', { stepUp: true })) as NextResponse).status).toBe(403);
  });
});

/* ----------------------------- step-up route ----------------------------- */

vi.mock('../../lib/passwords', () => ({ verifyPassword: async () => st.passwordOk, hashPassword: async (p: string) => `h:${p}` }));

describe('POST /api/platform/auth/step-up', async () => {
  const route = await import('../../app/api/platform/auth/step-up/route');
  const TOTP = 'JBSWY3DPEHPK3PXP';
  let ipN = 0;
  const call = (body: unknown) =>
    route.POST(new NextRequest('http://localhost/api/platform/auth/step-up', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${ipN}` } }));

  beforeEach(async () => {
    ipN++;
    st.viewer = { id: `${OWNER.slice(0, -2)}${String(ipN).padStart(2, '0')}`, email: 'o@x', name: 'O', role: 'owner', mfaEnabled: true };
    st.passwordOk = true;
    st.storeCalls = [];
  });

  it('a correct code sets the step-up cookie and is audited; a wrong one is refused and audited', async () => {
    vi.spyOn(store, 'findPlatformUserById').mockResolvedValue({ id: String(st.viewer!.id), email: 'o@x', name: 'O', platform_role: 'owner', password_hash: 'h', totp_secret: TOTP, totp_enabled: true, status: 'active', last_login_at: null });
    const bad = await call({ code: '000000' === totpAt(TOTP, Date.now()) ? '111111' : '000000' });
    expect(bad.status).toBe(401);
    expect(bad.headers.get('set-cookie') ?? '').not.toMatch(stepUp.STEP_UP_COOKIE);
    const good = await call({ code: totpAt(TOTP, Date.now()) });
    expect(good.status).toBe(200);
    expect(good.headers.get('set-cookie')).toMatch(new RegExp(`${stepUp.STEP_UP_COOKIE}=.+HttpOnly`, 'i'));
    expect(st.audit.map((a) => a.action)).toEqual(['Step-up failed', 'Step-up confirmed']);
  });

  it('five wrong codes lock it for the window', async () => {
    vi.spyOn(store, 'findPlatformUserById').mockResolvedValue({ id: String(st.viewer!.id), email: 'o@x', name: 'O', platform_role: 'owner', password_hash: 'h', totp_secret: TOTP, totp_enabled: true, status: 'active', last_login_at: null });
    for (let i = 0; i < 5; i++) await call({ code: 'abcdef' });
    expect((await call({ code: totpAt(TOTP, Date.now()) })).status).toBe(429);
  });

  it('without two-factor, the sign-in password confirms; a wrong one is refused and audited', async () => {
    vi.spyOn(store, 'findPlatformUserById').mockResolvedValue({ id: String(st.viewer!.id), email: 'o@x', name: 'O', platform_role: 'owner', password_hash: 'h', totp_secret: null, totp_enabled: false, status: 'active', last_login_at: null });
    const before = process.env.PLATFORM_MFA;
    delete process.env.PLATFORM_MFA;
    st.audit = [];
    st.passwordOk = false;
    const bad = await call({ action: 'password', password: 'db-password' });
    expect(bad.status).toBe(401);
    expect((await bad.json()).error).toMatch(/password you sign in to the Platform with/);
    expect(bad.headers.get('set-cookie') ?? '').not.toMatch(stepUp.STEP_UP_COOKIE);
    st.passwordOk = true;
    const good = await call({ action: 'password', password: 'right' });
    expect(good.status).toBe(200);
    expect(good.headers.get('set-cookie')).toMatch(new RegExp(`${stepUp.STEP_UP_COOKIE}=.+HttpOnly`, 'i'));
    expect(st.audit.map((a) => a.action)).toEqual(['Step-up failed: wrong password', 'Step-up confirmed (password)']);
    // With PLATFORM_MFA=required a password is not enough.
    process.env.PLATFORM_MFA = 'required';
    const refused = await call({ action: 'password', password: 'right' });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ stepUp: 'enroll' });
    if (before === undefined) delete process.env.PLATFORM_MFA;
    else process.env.PLATFORM_MFA = before;
  });

  it('someone with two-factor can’t confirm with a password', async () => {
    vi.spyOn(store, 'findPlatformUserById').mockResolvedValue({ id: String(st.viewer!.id), email: 'o@x', name: 'O', platform_role: 'owner', password_hash: 'h', totp_secret: TOTP, totp_enabled: true, status: 'active', last_login_at: null });
    const res = await call({ action: 'password', password: 'right' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ stepUp: 'required' });
    expect(res.headers.get('set-cookie') ?? '').not.toMatch(stepUp.STEP_UP_COOKIE);
  });

  it('setting up two-factor needs the password again, then a code from the new secret turns it on', async () => {
    let secret: string | null = null;
    let enabled = false;
    vi.spyOn(store, 'findPlatformUserById').mockImplementation(async () => ({ id: String(st.viewer!.id), email: 'o@x', name: 'O', platform_role: 'owner', password_hash: 'h', totp_secret: secret, totp_enabled: enabled, status: 'active', last_login_at: null }));
    vi.spyOn(store, 'setPlatformTotpSecret').mockImplementation(async (_id, s) => void (secret = s));
    vi.spyOn(store, 'enablePlatformTotp').mockImplementation(async () => void (enabled = true));
    expect((await call({ code: '123456' })).status).toBe(409);
    st.passwordOk = false;
    expect((await call({ action: 'setup', password: 'wrong' })).status).toBe(401);
    expect(secret).toBeNull();
    st.passwordOk = true;
    const setup = await (await call({ action: 'setup', password: 'right' })).json();
    expect(setup.secret).toBe(secret);
    const ok = await call({ code: totpAt(secret!, Date.now()) });
    expect(ok.status).toBe(200);
    expect(enabled).toBe(true);
    // Once on, it can't be replaced from here (an owner resets it from the team page).
    expect((await call({ action: 'setup', password: 'right' })).status).toBe(409);
  });
});

/* ----------------------- one-time authenticator codes ----------------------- */

describe('an authenticator code works only once', async () => {
  const { matchTotpStep } = await import('../../lib/platform/totp');
  const TOTP = 'JBSWY3DPEHPK3PXP';
  const STEP = 30_000;
  const now = Date.now();
  const counter = Math.floor(now / STEP);

  // Earlier blocks spy on store functions (e.g. setPlatformTotpSecret); these tests need the real ones.
  beforeEach(() => void vi.restoreAllMocks());

  it('matchTotpStep names the step a code belongs to: current or one either side, nothing further', () => {
    expect(matchTotpStep(TOTP, totpAt(TOTP, now), now)).toBe(counter);
    expect(matchTotpStep(TOTP, totpAt(TOTP, now - STEP), now)).toBe(counter - 1);
    expect(matchTotpStep(TOTP, totpAt(TOTP, now + STEP), now)).toBe(counter + 1);
    const far = totpAt(TOTP, now - 2 * STEP);
    if (![-1, 0, 1].some((d) => totpAt(TOTP, now + d * STEP) === far)) expect(matchTotpStep(TOTP, far, now)).toBeNull();
    expect(matchTotpStep(TOTP, 'abcdef', now)).toBeNull();
    expect(matchTotpStep('not base32!', '123456', now)).toBeNull();
  });

  it('claimPlatformTotpStep is one conditional UPDATE that only moves forward', async () => {
    const id = '33333333-3333-4333-8333-333333333333';
    await store.claimPlatformTotpStep(id, 1);
    // The real database applies this condition; the fake below mirrors it.
    expect(st.claimSql.replace(/\s+/g, ' ')).toBe('UPDATE platform_users SET totp_last_step = :step WHERE id = :id AND (totp_last_step IS NULL OR totp_last_step < :step) RETURNING id');
    delete st.lastSteps[id];
    expect(await store.claimPlatformTotpStep(id, 100)).toBe(true);
    expect(await store.claimPlatformTotpStep(id, 100)).toBe(false);
    expect(await store.claimPlatformTotpStep(id, 99)).toBe(false);
    expect(await store.claimPlatformTotpStep(id, 101)).toBe(true);
  });

  it('a new authenticator secret clears the last step, from setup and from an owner reset', async () => {
    st.teamSql = [];
    await store.setPlatformTotpSecret(OWNER, TOTP);
    const team = await import('../../lib/platform/team');
    await team.resetTeamTwoFactor(OWNER);
    expect(st.teamSql).toHaveLength(2);
    for (const sql of st.teamSql) expect(sql).toMatch(/totp_last_step = NULL/);
  });

  it('step-up: the same code twice is refused the second time, and so is an older one; both audited', async () => {
    const route = await import('../../app/api/platform/auth/step-up/route');
    const id = '44444444-4444-4444-8444-444444444444';
    st.viewer = { id, email: 'r@x', name: 'R', role: 'owner', mfaEnabled: true };
    vi.spyOn(store, 'findPlatformUserById').mockResolvedValue({ id, email: 'r@x', name: 'R', platform_role: 'owner', password_hash: 'h', totp_secret: TOTP, totp_enabled: true, status: 'active', last_login_at: null });
    const call = (code: string) =>
      route.POST(new NextRequest('http://localhost/api/platform/auth/step-up', { method: 'POST', body: JSON.stringify({ code }), headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.1' } }));
    st.audit = [];
    const current = totpAt(TOTP, Date.now());
    expect((await call(current)).status).toBe(200);
    const again = await call(current);
    expect(again.status).toBe(401);
    expect((await again.json()).error).toMatch(/already used/);
    expect(again.headers.get('set-cookie') ?? '').not.toMatch(stepUp.STEP_UP_COOKIE);
    const older = totpAt(TOTP, Date.now() - STEP);
    if (older !== current) expect((await call(older)).status).toBe(401);
    expect(st.audit.map((a) => a.action)).toContain('Step-up failed: code reused');
  });

  it('sign-in: a code used to sign in can’t be used to sign in again', async () => {
    const route = await import('../../app/api/platform/auth/verify/route');
    const { createPlatformToken, PLATFORM_COOKIE } = await import('../../lib/platform/session');
    const id = '55555555-5555-4555-8555-555555555555';
    vi.spyOn(store, 'findPlatformUserById').mockResolvedValue({ id, email: 's@x', name: 'S', platform_role: 'owner', password_hash: 'h', totp_secret: TOTP, totp_enabled: true, status: 'active', last_login_at: null });
    const pending = await createPlatformToken({ id, email: 's@x', role: 'owner' }, 'mfa');
    const call = (code: string) =>
      route.POST(new NextRequest('http://localhost/api/platform/auth/verify', { method: 'POST', body: JSON.stringify({ code }), headers: { 'content-type': 'application/json', cookie: `${PLATFORM_COOKIE}=${pending}`, 'x-forwarded-for': '10.9.9.2' } }));
    st.audit = [];
    const code = totpAt(TOTP, Date.now());
    expect((await call(code)).status).toBe(200);
    const replay = await call(code);
    expect(replay.status).toBe(401);
    expect((await replay.json()).error).toMatch(/already used/);
    expect(st.audit.map((a) => a.action)).toContain('Platform two-factor code reused');
  });
});

/* ----------------------- audit checkpoints (cut-off tail) ----------------------- */

describe('a saved checkpoint detects entries cut off the end of the audit log', async () => {
  const { parseAuditCheckpoint, formatAuditCheckpoint, startAuditHeadLog, __stopAuditHeadLogForTests } = await import('../../lib/platform/auditCheckpoint');
  beforeEach(() => {
    st.audit = [];
    vi.restoreAllMocks();
  });
  const write = async (...actions: string[]) => {
    for (const action of actions) await store.logPlatformAction({ actorId: OWNER, actorEmail: 'o@x', action });
  };
  const at = (seq: number) => st.audit.find((a) => Number(a.seq) === seq)!;

  it('parses and formats "<seq>:<hash>", and nothing else', () => {
    const hash = 'ab'.repeat(32);
    expect(parseAuditCheckpoint(` 42:${hash.toUpperCase()} `)).toEqual({ seq: 42, hash });
    expect(formatAuditCheckpoint({ seq: 42, hash })).toBe(`42:${hash}`);
    for (const bad of ['', '42', `0:${hash}`, `-1:${hash}`, `42:${hash.slice(1)}`, `42:${'g'.repeat(64)}`, `x:${hash}`, 42, null]) expect(parseAuditCheckpoint(bad)).toBeNull();
  });

  it('cut off the end: the chain alone still verifies, the checkpoint does not', async () => {
    await write('one', 'two', 'three', 'four');
    const checkpoint = { seq: 4, hash: String(at(4).hash) };
    expect((await store.verifyPlatformAudit(2000, checkpoint)).ok).toBe(true);
    st.audit.splice(2); // entries 3 and 4 removed (triggers bypassed)
    expect((await store.verifyPlatformAudit()).ok).toBe(true);
    const withCheckpoint = await store.verifyPlatformAudit(2000, checkpoint);
    expect(withCheckpoint.ok).toBe(false);
    expect(withCheckpoint.firstBreak?.seq).toBe(4);
    expect(withCheckpoint.firstBreak?.reason).toMatch(/now ends at entry 2.*removed from the end/);
  });

  it('cut back and rewritten past the checkpoint: the entry at its seq no longer matches', async () => {
    await write('one', 'two', 'three');
    const checkpoint = { seq: 3, hash: String(at(3).hash) };
    st.audit.splice(2);
    await write('forged three', 'four');
    expect((await store.verifyPlatformAudit()).ok).toBe(true);
    expect((await store.verifyPlatformAudit(2000, checkpoint)).firstBreak).toEqual({ seq: 3, reason: expect.stringMatching(/does not match the saved checkpoint/) });
  });

  it('an older checkpoint still passes while the log has only grown', async () => {
    await write('one', 'two');
    const checkpoint = { seq: 2, hash: String(at(2).hash) };
    await write('three', 'four', 'five');
    expect((await store.verifyPlatformAudit(2000, checkpoint)).ok).toBe(true);
  });

  it('POST /api/platform/audit/verify: refuses a malformed checkpoint, checks a good one, returns the head to save', async () => {
    const route = await import('../../app/api/platform/audit/verify/route');
    st.viewer = { id: OWNER, email: 'o@x', name: 'O', role: 'owner', mfaEnabled: true };
    await write('one', 'two');
    const call = (body: unknown) => route.POST(new NextRequest('http://localhost/api/platform/audit/verify', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }));
    expect((await call({ checkpoint: 'not one' })).status).toBe(400);
    const saved = `2:${at(2).hash}`;
    const ok = await (await call({ checkpoint: saved })).json();
    expect(ok).toMatchObject({ ok: true, checkpointChecked: true });
    expect(ok.checkpoint).toMatch(/^\d+:[0-9a-f]{64}$/);
    st.audit.splice(1);
    const cut = await (await call({ checkpoint: saved })).json();
    expect(cut.ok).toBe(false);
    expect(st.audit.some((a) => a.action === 'Audit log integrity checked' && JSON.parse(JSON.stringify(a.details)).checkpoint === saved)).toBe(true);
  });

  it('the server writes the head to its log a minute after start and then daily, once per process', async () => {
    vi.useFakeTimers();
    try {
      __stopAuditHeadLogForTests();
      const lines: string[] = [];
      let fail = false;
      const head = { seq: 7, hash: 'c'.repeat(64) };
      startAuditHeadLog(async () => {
        if (fail) throw new Error('relation "platform_audit_logs" has no column "seq"');
        return head;
      }, (l) => lines.push(l));
      startAuditHeadLog(async () => head, (l) => lines.push(`second ${l}`));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(lines).toEqual([expect.stringMatching(new RegExp(`^\\[audit-head\\] 7:${'c'.repeat(64)} at `))]);
      fail = true;
      await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
      expect(lines[1]).toMatch(/could not read the audit chain head/);
      expect(lines).toHaveLength(2);
    } finally {
      __stopAuditHeadLogForTests();
      vi.useRealTimers();
    }
  });
});

/* ------------- db:migrate:org uses the organization's own TLS ------------- */

describe('npm run db:migrate:org connects with the organization’s TLS mode and CA, not the shared database’s', async () => {
  const { childDatabaseEnv } = (await import('../../scripts/migrate-org-database.js')) as unknown as {
    childDatabaseEnv: (env: Record<string, string | undefined>, url: string, config: { tls_mode?: string }, ca?: string) => Record<string, string | undefined>;
  };
  const { sharedSslOptions } = (await import('../../db/config/ssl.js')) as unknown as {
    sharedSslOptions: (env: Record<string, string | undefined>, url: string) => { mode: string; ssl: Record<string, unknown> | false | null | undefined };
  };
  const shell = { DATABASE_URL: 'postgres://u:p@shared.supabase.example:6543/postgres', DATABASE_SSL_MODE: 'verify-full', DATABASE_SSL_CA: '-----BEGIN CERTIFICATE-----\nSHARED-CA\n-----END CERTIFICATE-----', NODE_ENV: 'production' };
  const url = 'postgres://acme:pw@acme-db.eu-west-1.rds.amazonaws.com:5432/acme';
  const ACME_CA = '-----BEGIN CERTIFICATE-----\nACME-RDS-CA\n-----END CERTIFICATE-----';

  it('verify-full with the organization’s CA: checked against ITS host and ITS CA', () => {
    const env = childDatabaseEnv(shell, url, { tls_mode: 'verify-full' }, ACME_CA);
    expect(env.DATABASE_URL).toBe(url);
    expect(sharedSslOptions(env, url)).toEqual({
      mode: 'verify-full',
      ssl: { require: true, rejectUnauthorized: true, servername: 'acme-db.eu-west-1.rds.amazonaws.com', ca: ACME_CA }
    });
  });

  it('no CA on the organization: the shared database’s CA is not carried over', () => {
    const env = childDatabaseEnv(shell, url, { tls_mode: 'verify-full' });
    expect(env.DATABASE_SSL_CA).toBeUndefined();
    expect(sharedSslOptions(env, url).ssl).not.toHaveProperty('ca');
  });

  it('the organization’s mode wins over the shell’s, in both directions', () => {
    expect(sharedSslOptions(childDatabaseEnv(shell, url, { tls_mode: 'require' }), url).mode).toBe('require');
    expect(sharedSslOptions(childDatabaseEnv({ ...shell, DATABASE_SSL_MODE: 'disable' }, url, { tls_mode: 'verify-full' }), url).mode).toBe('verify-full');
    expect(childDatabaseEnv(shell, url, {}).DATABASE_SSL_MODE).toBe('verify-full');
    expect(() => childDatabaseEnv(shell, url, { tls_mode: 'prefer' })).toThrow(/Unknown TLS mode/);
  });
});

/* ----------------------- CSP script nonces (opt-in) ----------------------- */

describe('CSP_SCRIPT_NONCE: scripts need this request’s nonce, not unsafe-inline', async () => {
  const csp = await import('../../lib/security/contentSecurityPolicy.js');
  const { getScriptNonceFromHeader } = (await import('next/dist/server/app-render/get-script-nonce-from-header.js')) as unknown as {
    getScriptNonceFromHeader: (value: string) => string | undefined;
  };
  const NONCE = 'q2FvbiBub25jZSAxMjM0NQ==';
  const directive = (policy: string, name: string) => policy.split('; ').find((d) => d.startsWith(`${name} `)) ?? '';

  it('is off unless asked for, only on/off are accepted, and CSP_MODE=off turns it off too', () => {
    expect(csp.scriptNonceEnabled({})).toBe(false);
    expect(csp.scriptNonceEnabled({ CSP_SCRIPT_NONCE: 'on' })).toBe(true);
    expect(csp.scriptNonceEnabled({ CSP_SCRIPT_NONCE: 'on', CSP_MODE: 'off' })).toBe(false);
    expect(() => csp.scriptNonceEnabled({ CSP_SCRIPT_NONCE: 'yes' })).toThrow(/on or off/);
  });

  it('the per-request policy: nonce + strict-dynamic for scripts, no unsafe-inline there; styles unchanged', () => {
    const h = csp.nonceCspHeader({ CSP_SCRIPT_NONCE: 'on', CSP_MODE: 'enforce', NODE_ENV: 'production' }, NONCE)!;
    expect(h.key).toBe('Content-Security-Policy');
    expect(directive(h.value, 'script-src')).toBe(`script-src 'self' 'nonce-${NONCE}' 'strict-dynamic'`);
    expect(directive(h.value, 'style-src')).toBe("style-src 'self' 'unsafe-inline'");
    expect(h.value).toMatch(/object-src 'none'.*frame-ancestors 'none'/);
    // Next's own parser finds it, so the framework's scripts get the nonce.
    expect(getScriptNonceFromHeader(h.value)).toBe(NONCE);
  });

  it('report-only by default, so it can be watched before it is enforced', () => {
    expect(csp.nonceCspHeader({ CSP_SCRIPT_NONCE: 'on', NODE_ENV: 'production' }, NONCE)!.key).toBe('Content-Security-Policy-Report-Only');
    expect(csp.nonceCspHeader({ NODE_ENV: 'production' }, NONCE)).toBeNull();
    expect(() => csp.nonceCspHeader({ CSP_SCRIPT_NONCE: 'on' }, 'short')).toThrow(/at least 16/);
  });

  it('the build fixes the setting for every bundle, and the root layout then renders every page per request', async () => {
    const { readFileSync } = await import('node:fs');
    const config = readFileSync('next.config.ts', 'utf8');
    expect(config).toMatch(/MX_CSP_SCRIPT_NONCE: scriptNonceEnabled\(process\.env\) \? 'on' : 'off'/);
    expect(config).toMatch(/MX_CSP_MODE: cspMode\(process\.env\)/);
    const layout = readFileSync('app/layout.tsx', 'utf8');
    expect(layout).toMatch(/if \(process\.env\.MX_CSP_SCRIPT_NONCE === 'on'\) await connection\(\);/);
    expect(layout).toMatch(/export default async function RootLayout/);
  });

  it('with nonces on, the static headers carry only the always-enforced baseline', () => {
    expect(csp.cspHeaders({ CSP_SCRIPT_NONCE: 'on', CSP_MODE: 'enforce', NODE_ENV: 'production' })).toEqual([
      { key: 'Content-Security-Policy', value: "object-src 'none'; base-uri 'self'; frame-ancestors 'none'" }
    ]);
  });

  it('proxy.ts: every page request gets a fresh nonce on the request and the response; APIs and the default build get none', async () => {
    const { proxy } = await import('../../proxy');
    const before = { mode: process.env.MX_CSP_MODE, nonce: process.env.MX_CSP_SCRIPT_NONCE };
    try {
      process.env.MX_CSP_MODE = 'enforce';
      process.env.MX_CSP_SCRIPT_NONCE = 'on';
      const page = async () => (await proxy(new NextRequest('https://app.test/pricing')))!;
      const [a, b] = [await page(), await page()];
      const nonceOf = (r: Response) => getScriptNonceFromHeader(r.headers.get('content-security-policy') ?? '');
      expect(nonceOf(a)).toMatch(/^[A-Za-z0-9+/]{22}==$/);
      expect(nonceOf(a)).not.toBe(nonceOf(b));
      // Forwarded to the page render as a request header (Next's override mechanism).
      expect(a.headers.get('x-middleware-request-content-security-policy')).toBe(a.headers.get('content-security-policy'));
      const api = (await proxy(new NextRequest('https://app.test/api/public/csp-report', { method: 'POST' })))!;
      expect(api.headers.get('content-security-policy')).toBeNull();
      process.env.MX_CSP_SCRIPT_NONCE = 'off';
      expect((await page()).headers.get('content-security-policy')).toBeNull();
    } finally {
      process.env.MX_CSP_MODE = before.mode;
      process.env.MX_CSP_SCRIPT_NONCE = before.nonce;
      if (before.mode === undefined) delete process.env.MX_CSP_MODE;
      if (before.nonce === undefined) delete process.env.MX_CSP_SCRIPT_NONCE;
    }
  });
});
