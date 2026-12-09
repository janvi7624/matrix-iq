import type { Metadata } from 'next';
import PricingPage from '@/components/landing/PricingPage';
import { publicPricingPlans } from '@/lib/publicPricing';

// Rendered per request for the same CDN-caching reason as app/login/page.tsx:
// a year-long cached copy would point at build chunks a later deploy removed.
// Per request also means a change saved in Platform → Plans & pricing shows
// here on the next page load.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Pricing',
  description: 'Plans and pricing for organizations using the platform — priced by users, storage and modules.',
};

export default async function Pricing() {
  return <PricingPage plans={await publicPricingPlans()} />;
}
