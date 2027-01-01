import InfoPage, { infoMetadata } from '@/components/landing/InfoPage';
import { RESOURCES_PAGE } from '@/lib/publicSite/guidePages';

// Per request for the same CDN-caching reason as app/login/page.tsx.
export const dynamic = 'force-dynamic';
export const metadata = infoMetadata(RESOURCES_PAGE);

export default function Page() {
  return <InfoPage page={RESOURCES_PAGE} />;
}
