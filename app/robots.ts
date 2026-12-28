import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { SITE } from '@/lib/landingContent';

// Allow-list, not deny-list: only the public marketing pages (and the assets
// needed to render them) may be crawled, so no private route is ever named
// here. robots.txt is NOT access control — every private page also requires a
// session (proxy.ts) and carries noindex (app/layout.tsx).
// No `host:` line: it is a Yandex-only directive that Bing Webmaster Tools
// reports as an error.
//
// Tenant addresses (<org>.<base domain>) serve the same app for one
// organization; they must not compete with the main site, so they disallow all.
export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = ((await headers()).get('host') || '').toLowerCase().split(':')[0];
  const mainHost = new URL(SITE.url).hostname;
  const isMainHost = host === mainHost || host === 'localhost' || host === '127.0.0.1' || host === '';
  if (!isMainHost) return { rules: [{ userAgent: '*', disallow: '/' }] };

  return {
    rules: [
      {
        userAgent: '*',
        allow: [
          '/$',
          '/pricing$',
          '/request-demo$',
          '/features$',
          '/features/',
          '/login$',
          '/llms.txt',
          '/opengraph-image',
          '/twitter-image',
          '/_next/static/',
          '/_next/image',
          '/*.png$',
          '/*.webp$',
          '/*.svg$',
          '/*.ico$'
        ],
        disallow: ['/']
      }
    ],
    sitemap: `${SITE.url}/sitemap.xml`
  };
}
