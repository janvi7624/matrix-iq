import type { Metadata } from 'next';
import PricingPage from '@/components/landing/PricingPage';
import { PLANS } from '@/lib/plans';
import { listPlatformPlans } from '@/lib/platform/planStore';

// Rendered per request for the same CDN-caching reason as app/login/page.tsx:
// a year-long cached copy would point at build chunks a later deploy removed.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Pricing',
  description: 'Plans and pricing for organizations using the platform — priced by users, storage and modules.',
};

export default async function Pricing() {
  // Prices as set in the Platform (Plans & pricing); the built-in ones if they can't be read.
  const saved = new Map((await listPlatformPlans().catch(() => [])).map((p) => [p.id, p]));
  const plans = PLANS.map((p) => {
    const s = saved.get(p.id);
    return s ? { ...p, monthlyPrice: s.price_monthly, yearlyPrice: s.price_yearly, extraUserPrice: s.extra_user_price } : p;
  });
  return <PricingPage plans={plans} />;
}
