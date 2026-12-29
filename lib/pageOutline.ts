import { modulePath } from './modulePathGate';

interface MenuItem {
  label: string;
  desc: string;
  href: string;
}

/**
 * The name to show while a page loads: its menu entry's, or for a page below
 * one (/projects/123) that entry's name with a record-shaped placeholder.
 */
export function outlineFor(pathname: string, modules: MenuItem[]): { title: string; subtitle: string; isRecord: boolean } {
  let best: MenuItem | null = null;
  let bestPath = '';
  for (const m of modules) {
    const path = modulePath(m.href);
    if (path === '/' || (pathname !== path && !pathname.startsWith(`${path}/`))) continue;
    // Two entries can open tabs of one page; the first is the page's own.
    if (path.length > bestPath.length) {
      best = m;
      bestPath = path;
    }
  }
  if (!best) return { title: '', subtitle: '', isRecord: false };
  const isRecord = pathname !== bestPath;
  return { title: best.label, subtitle: isRecord ? '' : best.desc, isRecord };
}
