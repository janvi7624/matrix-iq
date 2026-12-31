import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// What the timing log (lib/perfTiming.ts) may say about a request's address:
// the ROUTE, never what was filled into it. A share link's address is its
// access token, so /share/design/abc123 is logged as /share/design/[token].

/** Literal parts first, then [param], then [...rest]: the order Next.js matches in. */
const rank = (segment: string) => (segment.startsWith('[[...') ? '3' : segment.startsWith('[...') ? '2' : segment.startsWith('[') ? '1' : '0');

type Route = { page: string; parts: string[]; rank: string };

export function compileRoutes(pages: readonly string[]): Route[] {
  return pages
    .map((page) => {
      const parts = page.split('/').filter(Boolean);
      return { page, parts, rank: parts.map(rank).join('') };
    })
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
}

function matches({ parts }: Route, segments: string[]): boolean {
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].startsWith('[[...')) return true;
    if (parts[i].startsWith('[...')) return segments.length > i;
    if (i >= segments.length) return false;
    if (!parts[i].startsWith('[') && parts[i] !== segments[i]) return false;
  }
  return segments.length === parts.length;
}

/**
 * The route a request address belongs to. An address that is no known route
 * gives its first segment only, and not even that when it does not look like
 * an ordinary word or file name (it could be a token too).
 */
export function safeRoute(url: string, routes: readonly Route[]): string {
  const segments = url.split(/[?#]/)[0].split('/').filter(Boolean);
  const route = routes.find((r) => matches(r, segments));
  if (route) return route.page;
  const first = segments[0] ?? '';
  return /^[a-z_][a-z_-]{0,30}(\.[a-z]{2,5})?$/.test(first) ? `/${first}` : '/[other]';
}

/** x-perf-id marks a measuring run ("home-12"). Anything else is dropped, not shortened. */
export function safePerfId(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z]{1,12}-\d{1,6}$/.test(value) ? value : undefined;
}

/**
 * Every route of this build, from Next's own list, so it cannot go out of
 * date. Without the file (next dev) nothing is known, and only first segments
 * are logged.
 */
export function builtRoutes(dir = join(process.cwd(), '.next')): Route[] {
  try {
    const manifest = JSON.parse(readFileSync(join(dir, 'routes-manifest.json'), 'utf8')) as Record<'staticRoutes' | 'dynamicRoutes', { page: string }[]>;
    return compileRoutes([...manifest.staticRoutes, ...manifest.dynamicRoutes].map((r) => r.page));
  } catch {
    return [];
  }
}
