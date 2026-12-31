import type { Metadata } from 'next';
import RequestDemoPage from '@/components/landing/RequestDemoPage';
import { collectorConfig } from '@/lib/obedien/config';
import { parseQuoteRequest, summarizeQuoteRequest } from '@/lib/quoteRequest';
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

// /request-demo?plan=…&employees=…&cycle=…&features=a,b&storage=10 comes from
// /pricing "Request a quotation": the form shows the choice, priced from the
// catalog here, and sends the keys back with the request.
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (k: string) => (Array.isArray(q[k]) ? q[k][0] : q[k]);
  const selection = parseQuoteRequest({
    planId: one('plan'),
    employees: one('employees'),
    cycle: one('cycle'),
    features: one('features'),
    storageGb: one('storage')
  });
  const summary = selection ? await summarizeQuoteRequest(selection).catch(() => null) : null;
  return (
    <>
      <RequestDemoPage quote={selection && summary ? { selection, summary } : null} collector={collectorConfig()} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={jsonLdHtml(breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Request a demo', path: '/request-demo' }]))}
      />
    </>
  );
}
