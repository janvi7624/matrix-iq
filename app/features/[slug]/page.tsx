import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import FeaturePage from '@/components/landing/FeaturePage';
import { FEATURE_PAGES, findFeaturePage } from '@/lib/featurePages';
import { SITE } from '@/lib/landingContent';
import { INDEXABLE, SHARE_IMAGE, absoluteUrl, breadcrumbJsonLd, faqJsonLd, jsonLdHtml } from '@/lib/seo';

// Public product pages. Only the slugs in lib/featurePages.ts exist; anything
// else is a real 404 (dynamicParams = false), never a soft 200.
export const dynamicParams = false;

export function generateStaticParams() {
  return FEATURE_PAGES.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const page = findFeaturePage((await params).slug);
  if (!page) return {};
  const path = `/features/${page.slug}`;
  return {
    title: { absolute: page.seoTitle },
    description: page.seoDescription,
    keywords: page.keywords,
    alternates: { canonical: path },
    robots: INDEXABLE,
    openGraph: { title: page.seoTitle, description: page.seoDescription, url: path, type: 'website', siteName: 'MatrixIQ', images: [SHARE_IMAGE] },
    twitter: { card: 'summary_large_image', title: page.seoTitle, description: page.seoDescription, images: [SHARE_IMAGE.url] }
  };
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const page = findFeaturePage((await params).slug);
  if (!page) notFound();
  const related = page.related.map(findFeaturePage).filter((p): p is NonNullable<typeof p> => !!p);
  const path = `/features/${page.slug}`;
  const webPage = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: page.seoTitle,
    description: page.seoDescription,
    url: absoluteUrl(path),
    isPartOf: { '@id': `${SITE.url}/#website` },
    about: { '@type': 'SoftwareApplication', name: 'MatrixIQ', applicationCategory: 'BusinessApplication', url: SITE.url }
  };
  return (
    <>
      <FeaturePage page={page} related={related} />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdHtml(webPage)} />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdHtml(faqJsonLd(page.faq))} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={jsonLdHtml(breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Features', path: '/features' }, { name: page.navLabel, path }]))}
      />
    </>
  );
}
