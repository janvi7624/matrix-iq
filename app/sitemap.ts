import type { MetadataRoute } from 'next';
import { PUBLIC_CONTENT_UPDATED, PUBLIC_SEO_PAGES, absoluteUrl } from '@/lib/seo';
import { FEATURE_PAGES } from '@/lib/featurePages';

// Public, indexable, canonical pages only. /login is deliberately absent
// (crawlable so its noindex is seen, but not a page to rank), and so is every
// signed-in route.
export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date(PUBLIC_CONTENT_UPDATED);
  return [
    ...PUBLIC_SEO_PAGES.map((p) => ({
      url: absoluteUrl(p.path),
      lastModified,
      changeFrequency: p.changeFrequency,
      priority: p.priority
    })),
    ...FEATURE_PAGES.map((p) => ({
      url: absoluteUrl(`/features/${p.slug}`),
      lastModified,
      changeFrequency: 'monthly' as const,
      priority: 0.8
    }))
  ];
}
