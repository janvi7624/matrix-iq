import { SITE } from './landingContent';
import { CATEGORY_PAGE, GUIDE_PAGES, RESOURCES_PAGE } from './publicSite/guidePages';

// Shared SEO helpers for the public marketing pages. Everything else is the
// signed-in app and stays noindex (the root layout's default robots).

/** The public, indexable pages: the only URLs that go in sitemap.xml. */
export const PUBLIC_SEO_PAGES = [
  { path: '/', name: 'Home', changeFrequency: 'weekly', priority: 1 },
  { path: '/pricing', name: 'Pricing', changeFrequency: 'monthly', priority: 0.9 },
  { path: '/request-demo', name: 'Request a demo', changeFrequency: 'monthly', priority: 0.8 },
  { path: '/features', name: 'Features', changeFrequency: 'monthly', priority: 0.9 },
  { path: CATEGORY_PAGE.path, name: CATEGORY_PAGE.navLabel, changeFrequency: 'monthly', priority: 0.9 },
  { path: RESOURCES_PAGE.path, name: RESOURCES_PAGE.navLabel, changeFrequency: 'monthly', priority: 0.6 },
  ...GUIDE_PAGES.map((g) => ({ path: g.path, name: g.navLabel, changeFrequency: 'monthly' as const, priority: 0.6 })),
  { path: '/about', name: 'About', changeFrequency: 'yearly', priority: 0.5 },
  { path: '/contact', name: 'Contact', changeFrequency: 'yearly', priority: 0.5 },
  { path: '/terms', name: 'Terms', changeFrequency: 'yearly', priority: 0.2 },
  { path: '/privacy', name: 'Privacy', changeFrequency: 'yearly', priority: 0.2 }
] as const;

/**
 * Bump when public page content materially changes: sitemap lastModified
 * must be a real edit date, not "now" on every request (search engines learn
 * to ignore a lastmod that always changes).
 */
export const PUBLIC_CONTENT_UPDATED = '2027-01-01';

export const INDEXABLE = { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large' as const, 'max-snippet': -1 } };

/** Canonical absolute URL on the main marketing host (never a tenant subdomain). */
export function absoluteUrl(path: string): string {
  return `${SITE.url}${path === '/' ? '/' : path}`;
}

export function breadcrumbJsonLd(items: { name: string; path: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({ '@type': 'ListItem', position: i + 1, name: item.name, item: absoluteUrl(item.path) }))
  };
}

export function faqJsonLd(faq: { q: string; a: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } }))
  };
}

/** `<script type="application/ld+json">` body, with `<` escaped so content can never close the tag. */
export function jsonLdHtml(data: unknown): { __html: string } {
  return { __html: JSON.stringify(data).replace(/</g, '\\u003c') };
}

/**
 * The share image (app/opengraph-image.tsx). A page that sets its own
 * openGraph/twitter object replaces the inherited one, image included, so
 * sub-pages must name it explicitly.
 */
export const SHARE_IMAGE = { url: '/opengraph-image', width: 1200, height: 630, alt: 'MatrixIQ — Every process, connected.' };
