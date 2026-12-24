import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

// Outbound connection targets supplied by an operator or a customer
// (docs/enterprise-saas-audit.md §6.3 — SSRF). Before any connection test or
// pool, the host is resolved ONCE and every address checked; the connection
// is then made to that pinned IP (TLS still verifies the original hostname),
// so a DNS answer can't change between the check and the connect.
//
// Always refused: loopback, unspecified, link-local (incl. the cloud metadata
// address 169.254.169.254), multicast, broadcast, reserved.
// Refused unless the configuration allows a private network (on-prem or
// customer-managed over a VPN / peering): RFC 1918, CGNAT 100.64/10, IPv6 ULA.
// INFRA_ALLOW_LOCAL_TARGETS=1 (tests / local development only, never in
// production) allows loopback and private targets.

export class TargetRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TargetRefusedError';
  }
}

export const ALLOWED_DATABASE_PORTS: readonly number[] = [5432, 5433, 5434, 5435, 6432, 6543];

const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;

export type AddressClass = 'public' | 'private' | 'loopback' | 'forbidden';

function ipv4Parts(ip: string): number[] {
  return ip.split('.').map((p) => Number(p));
}

/**
 * The eight 16-bit groups of an IPv6 address, whatever its spelling: "::"
 * compression, leading zeros, upper case, a trailing dotted IPv4 part, a
 * zone id ("%eth0"). null if it isn't one. Pure. Classification works on
 * these numbers, so "0:0:0:0:0:0:0:1" can't pass for something other than
 * ::1, nor "::ffff:a9fe:a9fe" for something other than 169.254.169.254.
 */
export function expandIpv6(ip: string): number[] | null {
  let text = ip.toLowerCase().split('%')[0];
  const dotted = text.match(/^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (dotted) {
    const parts = dotted[2].split('.').map(Number);
    if (parts.some((p) => p > 255)) return null;
    text = `${dotted[1]}${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const group = (part: string) => (part ? part.split(':') : []);
  const head = group(halves[0]);
  const tail = halves.length === 2 ? group(halves[1]) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  if (all.length !== 8 || all.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return all.map((g) => parseInt(g, 16));
}

/** Classifies one literal IP address. Pure. */
export function classifyAddress(ip: string): AddressClass {
  const family = isIP(ip);
  if (family === 4) {
    const [a, b] = ipv4Parts(ip);
    if (a === 127) return 'loopback';
    if (a === 0 || a >= 224) return 'forbidden'; // unspecified, multicast, reserved, broadcast
    if (a === 169 && b === 254) return 'forbidden'; // link-local + metadata
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private';
    if (a === 100 && b >= 64 && b <= 127) return 'private'; // CGNAT
    if (a === 192 && b === 0 && ipv4Parts(ip)[2] === 0) return 'forbidden'; // IETF protocol assignments
    if (a === 198 && (b === 18 || b === 19)) return 'forbidden'; // benchmarking
    const c = ipv4Parts(ip)[2];
    if ((a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return 'forbidden'; // documentation
    return 'public';
  }
  if (family === 6) {
    const h = expandIpv6(ip);
    if (!h) return 'forbidden';
    const zeros = (from: number, to: number) => h.slice(from, to).every((x) => x === 0);
    const v4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
    if (zeros(0, 8)) return 'forbidden'; // :: unspecified, in any spelling
    if (zeros(0, 7) && h[7] === 1) return 'loopback'; // ::1, in any spelling
    if (zeros(0, 5) && h[5] === 0xffff) return classifyAddress(v4(h[6], h[7])); // ::ffff:a.b.c.d (also hex form)
    if (zeros(0, 4) && h[4] === 0xffff && h[5] === 0) return classifyAddress(v4(h[6], h[7])); // ::ffff:0:a.b.c.d (SIIT)
    if (zeros(0, 6)) return 'forbidden'; // ::a.b.c.d IPv4-compatible (deprecated)
    if (h[0] === 0x64 && h[1] === 0xff9b && zeros(2, 6)) return classifyAddress(v4(h[6], h[7])); // NAT64 well-known prefix
    if (h[0] === 0x64 && h[1] === 0xff9b && h[2] === 1) return 'forbidden'; // NAT64 local-use 64:ff9b:1::/48
    if (h[0] === 0x2002) return classifyAddress(v4(h[1], h[2])); // 6to4 carries an IPv4 address
    if (h[0] === 0x2001 && h[1] === 0) return 'forbidden'; // Teredo
    if (h[0] === 0x2001 && h[1] === 0x0db8) return 'forbidden'; // documentation
    if (h[0] === 0x100 && zeros(1, 4)) return 'forbidden'; // discard-only 100::/64
    if ((h[0] & 0xffc0) === 0xfe80) return 'forbidden'; // link-local
    if ((h[0] & 0xffc0) === 0xfec0) return 'forbidden'; // site-local (deprecated)
    if ((h[0] & 0xff00) === 0xff00) return 'forbidden'; // multicast
    if (h[0] === 0xfd00 && h[1] === 0x0ec2) return 'forbidden'; // AWS IPv6 metadata endpoint fd00:ec2::254
    if ((h[0] & 0xfe00) === 0xfc00) return 'private'; // ULA
    return 'public';
  }
  return 'forbidden';
}

export interface TargetPolicy {
  allowPrivateNetwork: boolean;
  allowLocal?: boolean;
}

export function localTargetsAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV !== 'production' && (env.INFRA_ALLOW_LOCAL_TARGETS || '').trim() === '1';
}

/** Is an address of this class allowed under the policy? Pure. */
export function addressAllowed(cls: AddressClass, policy: TargetPolicy): boolean {
  if (cls === 'public') return true;
  if (cls === 'forbidden') return false;
  if (cls === 'loopback') return !!policy.allowLocal;
  return policy.allowPrivateNetwork || !!policy.allowLocal;
}

export function validHostname(host: string): boolean {
  return isIP(host) !== 0 || HOST_RE.test(host);
}

export interface PinnedTarget {
  host: string;
  address: string;
  port: number;
}

type Resolver = (host: string) => Promise<{ address: string; family: number }[]>;
const defaultResolver: Resolver = (host) => lookup(host, { all: true, verbatim: true });

/**
 * Resolves `host` and refuses it unless EVERY address is allowed (a name with
 * one public and one internal answer is refused). Returns the first address
 * to connect to.
 */
export async function checkTarget(host: string, port: number, policy: TargetPolicy, resolve: Resolver = defaultResolver): Promise<PinnedTarget> {
  const name = (host || '').trim().toLowerCase();
  if (!name || !validHostname(name)) throw new TargetRefusedError('The host name is not valid.');
  if (!ALLOWED_DATABASE_PORTS.includes(port)) {
    throw new TargetRefusedError(`Port ${port} is not allowed. Allowed: ${ALLOWED_DATABASE_PORTS.join(', ')}.`);
  }
  let addresses: { address: string }[];
  if (isIP(name)) addresses = [{ address: name }];
  else {
    try {
      addresses = await resolve(name);
    } catch {
      throw new TargetRefusedError('The host name could not be resolved.');
    }
  }
  if (!addresses.length) throw new TargetRefusedError('The host name could not be resolved.');
  for (const { address } of addresses) {
    const cls = classifyAddress(address);
    if (!addressAllowed(cls, policy)) {
      throw new TargetRefusedError(
        cls === 'private'
          ? 'The host resolves to a private network address. Allow a private network only for on-premises or customer-managed databases reached over a VPN or peering.'
          : 'The host resolves to an address that is never allowed (loopback, link-local, metadata or reserved).'
      );
    }
  }
  return { host: name, address: addresses[0].address, port };
}
