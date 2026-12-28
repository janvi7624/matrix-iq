import InfoPage, { infoMetadata } from '@/components/landing/InfoPage';
import { infoPage } from '@/lib/publicSite/infoPages';

const PAGE = infoPage('/contact');

// Per request for the same CDN-caching reason as app/login/page.tsx.
export const dynamic = 'force-dynamic';
export const metadata = infoMetadata(PAGE);

export default function Page() {
  return <InfoPage page={PAGE} />;
}
