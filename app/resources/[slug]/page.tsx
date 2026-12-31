import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import InfoPage, { infoMetadata } from '@/components/landing/InfoPage';
import { RESOURCES_PAGE, guidePage } from '@/lib/publicSite/guidePages';

// Only the guides in lib/publicSite/guidePages.ts exist; any other slug is a 404.
// Per request for the same CDN-caching reason as app/login/page.tsx.
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const page = guidePage((await params).slug);
  return page ? infoMetadata(page) : {};
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const page = guidePage((await params).slug);
  if (!page) notFound();
  return <InfoPage page={page} parent={RESOURCES_PAGE} />;
}
