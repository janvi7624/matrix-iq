import type { Metadata } from 'next';
import RequestDemoPage from '@/components/landing/RequestDemoPage';
import { INDEXABLE, SHARE_IMAGE, breadcrumbJsonLd, jsonLdHtml } from '@/lib/seo';

const DESCRIPTION =
  'Book a 30-minute MatrixIQ walkthrough. See CRM, AI lead intelligence, quotations, project delivery, partner portal, HR and accounts mapped onto your own workflow.';

export const metadata: Metadata = {
  title: { absolute: 'Request a demo — MatrixIQ' },
  description: DESCRIPTION,
  alternates: { canonical: '/request-demo' },
  robots: INDEXABLE,
  openGraph: { title: 'Request a demo — MatrixIQ', description: DESCRIPTION, url: '/request-demo', type: 'website', siteName: 'MatrixIQ', images: [SHARE_IMAGE] },
  twitter: { card: 'summary_large_image', title: 'Request a demo — MatrixIQ', description: DESCRIPTION, images: [SHARE_IMAGE.url] }
};

// Rendered per request, as before: a cached copy could point at build files a
// later deploy removed.
export const dynamic = 'force-dynamic';

export default function Page() {
  return (
    <>
      <RequestDemoPage />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={jsonLdHtml(breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Request a demo', path: '/request-demo' }]))}
      />
    </>
  );
}
