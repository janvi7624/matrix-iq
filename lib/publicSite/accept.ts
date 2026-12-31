/**
 * True when the client asks for Markdown at least as strongly as for HTML.
 * Browsers never name text/markdown, so they always get the web page. Pure
 * (imported by proxy.ts).
 */
export function prefersMarkdown(accept: string | null): boolean {
  const weights = new Map<string, number>();
  for (const part of (accept ?? '').toLowerCase().split(',')) {
    const [type, ...params] = part.split(';').map((s) => s.trim());
    const q = params.find((p) => p.startsWith('q='));
    weights.set(type, q ? Number(q.slice(2)) || 0 : 1);
  }
  const markdown = weights.get('text/markdown') ?? 0;
  return markdown > 0 && markdown >= (weights.get('text/html') ?? 0);
}

/** Set by proxy.ts on a request that gets the Markdown copy, for the rewrites in next.config.ts. */
export const MARKDOWN_HEADER = 'x-mx-markdown';
