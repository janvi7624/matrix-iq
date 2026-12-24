import { afterEach, describe, expect, it, vi } from 'vitest';
import { addressAllowed, checkTarget, classifyAddress, expandIpv6, TargetRefusedError } from '../../lib/infrastructure/targetGuard';

// Phase 9 — SSRF and credential-leak tests (docs/enterprise-saas-audit.md §17;
// brief §16 items 5 and 6, brief §11 "Prevent private IP/metadata endpoint
// SSRF" and "Prevent credentials from appearing in logs, errors, analytics,
// or browser responses").

const PASSWORD = 'S3cr3t-Pa55word!xyz';
const strict = { allowPrivateNetwork: false };
const resolveTo = (...ips: string[]) => async () => ips.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

describe('SSRF: addresses that must never be reached', () => {
  // Every spelling of loopback, unspecified, the cloud metadata service,
  // link-local and the other special ranges — whether given as a literal or
  // returned by DNS.
  const NEVER: [string, string][] = [
    ['169.254.169.254', 'AWS/GCP/Azure metadata'],
    ['169.254.170.2', 'ECS task metadata'],
    ['0.0.0.0', 'unspecified'],
    ['255.255.255.255', 'broadcast'],
    ['224.0.0.1', 'multicast'],
    ['192.0.0.8', 'IETF protocol assignments'],
    ['198.18.0.1', 'benchmarking'],
    ['192.0.2.10', 'documentation'],
    ['203.0.113.5', 'documentation'],
    ['::', 'IPv6 unspecified'],
    ['0:0:0:0:0:0:0:0', 'IPv6 unspecified, long form'],
    ['::ffff:169.254.169.254', 'metadata as IPv4-mapped'],
    ['::ffff:a9fe:a9fe', 'metadata as IPv4-mapped, hex'],
    ['0:0:0:0:0:ffff:a9fe:a9fe', 'metadata as IPv4-mapped, long hex'],
    ['::ffff:0:a9fe:a9fe', 'metadata as SIIT'],
    ['64:ff9b::a9fe:a9fe', 'metadata through NAT64'],
    ['64:ff9b::169.254.169.254', 'metadata through NAT64, dotted'],
    ['2002:a9fe:a9fe::1', 'metadata through 6to4'],
    ['fd00:ec2::254', 'AWS IPv6 metadata'],
    ['FD00:EC2:0:0:0:0:0:254', 'AWS IPv6 metadata, upper case long form'],
    ['fe80::1', 'IPv6 link-local'],
    ['fe80::1%eth0', 'IPv6 link-local with zone'],
    ['febf:ffff::1', 'IPv6 link-local, top of range'],
    ['fec0::1', 'IPv6 site-local'],
    ['ff02::1', 'IPv6 multicast'],
    ['::127.0.0.1', 'IPv4-compatible'],
    ['2001:0:4136:e378:8000:63bf:3fff:fdd2', 'Teredo'],
    ['2001:db8::1', 'documentation'],
    ['64:ff9b:1::1', 'NAT64 local-use'],
    ['100::1', 'discard-only'],
    ['not-an-ip', 'garbage']
  ];
  for (const [ip, what] of NEVER) {
    it(`${ip} (${what}) is forbidden`, () => {
      expect(classifyAddress(ip)).toBe('forbidden');
      expect(addressAllowed(classifyAddress(ip), { allowPrivateNetwork: true, allowLocal: true })).toBe(false);
    });
  }

  it('every spelling of loopback is loopback, refused unless local targets are allowed', () => {
    for (const ip of ['127.0.0.1', '127.255.0.9', '::1', '0:0:0:0:0:0:0:1', '0000:0000:0000:0000:0000:0000:0000:0001', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::']) {
      expect(classifyAddress(ip), ip).toBe('loopback');
      expect(addressAllowed(classifyAddress(ip), { allowPrivateNetwork: true }), ip).toBe(false);
    }
  });

  it('private ranges need an explicit private-network setting, in every spelling', () => {
    for (const ip of ['10.0.0.1', '172.16.5.5', '172.31.255.255', '192.168.1.1', '100.64.0.1', 'fc00::1', 'fd12:3456::1', '::ffff:10.0.0.1', '::ffff:a00:1', '2002:c0a8:101::1']) {
      expect(classifyAddress(ip), ip).toBe('private');
      expect(addressAllowed(classifyAddress(ip), strict), ip).toBe(false);
      expect(addressAllowed(classifyAddress(ip), { allowPrivateNetwork: true }), ip).toBe(true);
    }
  });

  it('ordinary public addresses pass', () => {
    for (const ip of ['52.95.110.1', '8.8.8.8', '172.32.0.1', '2600:1f18::1', '::ffff:34.1.2.3', '2002:3401:203::1']) expect(classifyAddress(ip), ip).toBe('public');
  });

  it('expandIpv6 reads every spelling and refuses malformed text', () => {
    expect(expandIpv6('::1')).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(expandIpv6('1::')).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
    expect(expandIpv6('::ffff:1.2.3.4')).toEqual([0, 0, 0, 0, 0, 0xffff, 0x102, 0x304]);
    for (const bad of ['1::2::3', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '::ffff:1.2.3.400', 'g::1', '12345::1', '1:2:3:4:5:6:7::8']) expect(expandIpv6(bad), bad).toBeNull();
  });

  it('a host name is refused if ANY of its addresses is internal (DNS answer mixing)', async () => {
    await expect(checkTarget('db.example.com', 5432, strict, resolveTo('52.1.2.3', '::ffff:a9fe:a9fe'))).rejects.toBeInstanceOf(TargetRefusedError);
    await expect(checkTarget('db.example.com', 5432, strict, resolveTo('0:0:0:0:0:0:0:1'))).rejects.toThrow(/never allowed/);
  });

  it('decimal, octal and hex IPv4 spellings are names, so their resolved address is what is checked', async () => {
    for (const host of ['2130706433', '0177.0.0.1', '0x7f000001', '017700000001']) {
      await expect(checkTarget(host, 5432, strict, resolveTo('127.0.0.1')), host).rejects.toBeInstanceOf(TargetRefusedError);
    }
  });

  it('URLs, credentials in the host, paths and odd ports are refused before any lookup', async () => {
    const resolver = vi.fn(resolveTo('52.1.2.3'));
    for (const host of ['http://db.example.com', 'user:pw@db.example.com', 'db.example.com/x', 'db.example.com:5432', '', ' ', 'a'.repeat(254)]) {
      await expect(checkTarget(host, 5432, strict, resolver), host).rejects.toThrow(/not valid/);
    }
    for (const port of [22, 80, 443, 3306, 6379, 2375, 0, 65536]) await expect(checkTarget('db.example.com', port, strict, resolver)).rejects.toThrow(/not allowed/);
    expect(resolver).not.toHaveBeenCalled();
  });

  it('the connection goes to the address that was checked (no second lookup to rebind)', async () => {
    const resolver = vi.fn(resolveTo('52.1.2.3'));
    expect(await checkTarget('db.example.com', 5432, strict, resolver)).toEqual({ host: 'db.example.com', address: '52.1.2.3', port: 5432 });
    expect(resolver).toHaveBeenCalledTimes(1);
  });
});

/* ------------------------------ credential leaks ------------------------------ */

vi.mock('../../lib/infrastructure/secrets', async (orig) => ({
  ...(await orig<typeof import('../../lib/infrastructure/secrets')>()),
  resolveSecret: async () => PASSWORD
}));

describe('credentials never leave in an error', () => {
  afterEach(() => vi.restoreAllMocks());

  it('safeMessage blanks the secret, connection strings and key=value secrets', async () => {
    const { safeMessage } = await import('../../lib/infrastructure/connectionTest');
    const msg = safeMessage(new Error(`could not connect to postgres://app:${PASSWORD}@db:5432/x; password=${PASSWORD} sslkey='k' token: abc raw ${PASSWORD}`), [PASSWORD]);
    expect(msg).not.toContain(PASSWORD);
    expect(msg).not.toMatch(/postgres:\/\//);
    expect(msg).toMatch(/password=\[redacted\]/);
    expect(msg).toMatch(/sslkey=\[redacted\]/);
    expect(msg).toMatch(/token=\[redacted\]/);
    // Known driver errors become fixed text.
    expect(safeMessage(Object.assign(new Error(`password authentication failed: ${PASSWORD}`), { code: '28P01' }))).toBe('Password authentication failed.');
  });

  it('a failed connection test reports, logs and returns no password — whatever the driver says', async () => {
    const { testDatabaseTarget } = await import('../../lib/infrastructure/connectionTest');
    const logged: string[] = [];
    for (const k of ['log', 'warn', 'error', 'info'] as const) vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(' ')));
    const configs: Record<string, unknown>[] = [];
    const outcome = await testDatabaseTarget(
      { orgId: 'o', version: 1, host: '52.1.2.3', port: 5432, database: 'd', username: 'u', secretRef: 'env:X', caCertRef: null, tlsMode: 'require', allowPrivateNetwork: false, poolMax: 2, statementTimeoutMs: 1000, schemaVersion: null },
      (config) => {
        configs.push(config);
        return {
          connect: async () => {
            throw new Error(`FATAL: connection for user "u" with password "${PASSWORD}" rejected (sslpassword=${PASSWORD})`);
          },
          query: async () => ({ rows: [] }),
          end: async () => undefined
        };
      }
    );
    expect(configs[0].password).toBe(PASSWORD); // it was used …
    expect(outcome.ok).toBe(false);
    expect(JSON.stringify(outcome)).not.toContain(PASSWORD); // … and never comes back
    expect(logged.join('\n')).not.toContain(PASSWORD);
  });

  it('TLS is judged from our own socket: behind a pooler the server says "not encrypted" about its own link', async () => {
    const { testDatabaseTarget, clientSocketEncrypted } = await import('../../lib/infrastructure/connectionTest');
    const target = { orgId: 'o', version: 1, host: '52.1.2.3', port: 6543, database: 'd', username: 'u', secretRef: 'env:X', caCertRef: null, tlsMode: 'require' as const, allowPrivateNetwork: false, poolMax: 2, statementTimeoutMs: 1000, schemaVersion: null };
    const fake = (encrypted: boolean | undefined, serverSsl: boolean) => () => ({
      connect: async () => undefined,
      query: async (sql: string) => ({ rows: [sql.includes('pg_stat_ssl') ? { ssl: serverSsl } : sql.includes('version()') ? { v: 'PostgreSQL 17.1 on x' } : { name: null }] }),
      end: async () => undefined,
      connection: encrypted === undefined ? undefined : { stream: { encrypted } }
    });
    // Supabase / PgBouncer: our socket is TLS, the pooler's link to Postgres is not.
    expect((await testDatabaseTarget(target, fake(true, false))).tls).toBe(true);
    // Our socket is plain: not encrypted, whatever the server says.
    expect((await testDatabaseTarget(target, fake(false, true))).tls).toBe(false);
    // A client that does not expose its socket: the server's answer stands.
    expect((await testDatabaseTarget(target, fake(undefined, true))).tls).toBe(true);
    expect((await testDatabaseTarget(target, fake(undefined, false))).tls).toBe(false);
    expect(clientSocketEncrypted({})).toBeNull();
  });
});
