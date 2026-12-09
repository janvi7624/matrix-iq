// Client-safe. Which page paths a viewer may not open because Module Manager
// / Department Master limits a feature to other departments.
//
// Most feature pages have no server-side module check of their own — hiding
// the tile was the only control — so without this a department that had a
// feature taken away could still open it by typing the URL. AppShell's
// ModuleAccessGate asks isPathBlocked on every page.

/** "/quotation?tab=existing" -> "/quotation". */
export function modulePath(href: string): string {
  const path = href.split(/[?#]/)[0].replace(/\/+$/, '');
  return path || '/';
}

function matches(pathname: string, path: string): boolean {
  return path !== '/' && (pathname === path || pathname.startsWith(`${path}/`));
}

/**
 * Pure. Blocked when the most specific feature path covering `pathname`
 * belongs only to blocked features — a visible feature at the same or a more
 * specific path wins, so a shared page (two tiles, one path) stays open.
 */
export function isPathBlocked(pathname: string, blockedPaths: readonly string[], visiblePaths: readonly string[]): boolean {
  const clean = modulePath(pathname);
  const longest = (list: readonly string[]) => list.filter((p) => matches(clean, p)).reduce((n, p) => Math.max(n, p.length), -1);
  const blocked = longest(blockedPaths);
  if (blocked < 0) return false;
  return longest(visiblePaths) < blocked;
}
