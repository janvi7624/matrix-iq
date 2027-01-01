import { redirect } from 'next/navigation';
import { Tags } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import PricingDashboard from '@/components/platform/PricingDashboard';
import { EmptyState, PageHeader } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';
import { getGstSettings } from '@/lib/platform/billing';
import { loadModulePricingOrNull } from '@/lib/platform/modulePricingStore';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';

export const dynamic = 'force-dynamic';

// Platform → Pricing: what each module, user and GB costs, the Administration
// rule, the yearly discount and GST. The website and every organization's own
// subscription page read these prices.
export default async function PricingDashboardPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const [catalog, gst] = await Promise.all([loadModulePricingOrNull(), getGstSettings()]);
  return (
    <>
      <PageHeader
        icon={Tags}
        title="Pricing"
        description="Customers pick their own modules, users and storage at these prices. A change applies to new requests only: an active subscription keeps the prices it was agreed at."
        actions={
          <>
            <Link href="/pricing" className={styles.secondary}>View pricing page</Link>
            <Link href="/platform/plans/requests" className={styles.secondary}>Subscription requests</Link>
            <Link href="/platform/plans/quotes" className={styles.secondary}>Quotations</Link>
            <Link href="/platform/plans/history" className={styles.secondary}>History</Link>
          </>
        }
      />
      {catalog ? (
        <PricingDashboard initial={catalog} canEdit={platformCan(viewer, 'managePlans')} gstRegistered={!!gst.sellerGstin} />
      ) : (
        <EmptyState icon={Tags} title="Prices can’t be read" text="The database may not be up to date. Run the latest database migration, then reload this page." />
      )}
    </>
  );
}
