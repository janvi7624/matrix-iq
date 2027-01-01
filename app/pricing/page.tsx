import type { Metadata } from 'next';
import PricingPage from '@/components/landing/PricingPage';
import { publicModulePricing } from '@/lib/publicPricing';
import { PRICING_FAQ } from '@/components/landing/pricingFaq';
import { INDEXABLE, SHARE_IMAGE, breadcrumbJsonLd, faqJsonLd, jsonLdHtml } from '@/lib/seo';

const TITLE = 'MatrixIQ pricing — choose your modules, users and storage';
const DESCRIPTION =
  'Build your own MatrixIQ subscription: pick only the modules you need, add users and storage, and see the price with GST at once. Monthly or yearly billing.';

// Rendered per request for the same CDN-caching reason as app/login/page.tsx:
// a year-long cached copy would point at build chunks a later deploy removed.
// Per request also means a change saved in Platform → Pricing shows
// here on the next page load.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: '/pricing' },
  robots: INDEXABLE,
  openGraph: { title: TITLE, description: DESCRIPTION, url: '/pricing', type: 'website', siteName: 'MatrixIQ', images: [SHARE_IMAGE] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: [SHARE_IMAGE.url] }
};

export default async function Pricing() {
  return (
    <>
      <PricingPage catalog={await publicModulePricing()} />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdHtml(faqJsonLd(PRICING_FAQ))} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={jsonLdHtml(breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Pricing', path: '/pricing' }]))}
      />
    </>
  );
}
