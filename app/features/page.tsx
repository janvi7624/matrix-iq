import type { Metadata } from 'next';
import FeaturesIndexPage from '@/components/landing/FeaturesIndexPage';
import { INDEXABLE, SHARE_IMAGE, breadcrumbJsonLd, jsonLdHtml } from '@/lib/seo';

const TITLE = 'MatrixIQ features — CRM, quotations, projects, procurement & partners';
const DESCRIPTION =
  'Explore MatrixIQ modules: CRM and lead management, quotation management, project and task management, BOM and procurement, partner portal and workflow automation — one connected business platform.';

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: '/features' },
  robots: INDEXABLE,
  openGraph: { title: TITLE, description: DESCRIPTION, url: '/features', type: 'website', siteName: 'MatrixIQ', images: [SHARE_IMAGE] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: [SHARE_IMAGE.url] }
};

export default function Page() {
  return (
    <>
      <FeaturesIndexPage />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={jsonLdHtml(breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Features', path: '/features' }]))}
      />
    </>
  );
}
