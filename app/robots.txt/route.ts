import { SITE } from '@/lib/landingContent';

// A route rather than app/robots.ts: Next's robots metadata cannot write a
// Content-Signal line.
//
// Allow-list, not deny-list: only the public marketing pages (and the assets
// needed to render them) may be crawled, so no private route is ever named
// here. robots.txt is NOT access control — every private page also requires a
// session (proxy.ts) and carries noindex (app/layout.tsx).
// No `host:` line: it is a Yandex-only directive that Bing Webmaster Tools
// reports as an error.
//
// Tenant addresses (<org>.<base domain>) serve the same app for one
// organization; they must not compete with the main site, so they disallow all.
const ALLOW = [
  '/$',
  '/pricing$',
  '/request-demo$',
  '/features$',
  '/features/',
  '/about$',
  '/contact$',
  '/terms$',
  '/login$',
  '/llms.txt',
  '/.well-known/',
  '/api/public/mcp',
  '/opengraph-image',
  '/twitter-image',
  '/_next/static/',
  '/_next/image',
  '/*.png$',
  '/*.webp$',
  '/*.svg$',
  '/*.ico$'
];

// How the public text may be used (contentsignals.org): shown in search and
// read by AI assistants to answer a question, but not used to train models.
const CONTENT_SIGNAL = 'search=yes, ai-input=yes, ai-train=no';

export function GET(request: Request) {
  const host = (request.headers.get('host') || '').toLowerCase().split(':')[0];
  const isMainHost = ['', 'localhost', '127.0.0.1', new URL(SITE.url).hostname].includes(host);
  const lines = isMainHost
    ? ['User-Agent: *', `Content-Signal: ${CONTENT_SIGNAL}`, ...ALLOW.map((p) => `Allow: ${p}`), 'Disallow: /', '', `Sitemap: ${SITE.url}/sitemap.xml`]
    : ['User-Agent: *', 'Disallow: /'];
  return new Response(`${lines.join('\n')}\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
