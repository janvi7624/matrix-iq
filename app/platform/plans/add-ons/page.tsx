import { redirect } from 'next/navigation';
import { PackagePlus } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { getAddOns, getPricingRules } from '@/lib/platform/pricing';
import AddOnsManager from '@/components/platform/AddOnsManager';
import { PageHeader } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';

export const dynamic = 'force-dynamic';

// Platform → Plans → Add-ons: features and extras sold on top of a plan.
export default async function AddOnsPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const [{ model, catalog }, { rules }] = await Promise.all([getAddOns(), getPricingRules()]);
  return (
    <>
      <PageHeader
        back={{ href: '/platform/plans', label: 'Plans & pricing' }}
        icon={PackagePlus}
        title="Add-ons"
        description="Sold on top of any plan that doesn't include them. A feature's monthly base price is multiplied by the organization's employee multiplier (Billing rules). Organizations keep the price they agreed to until renewed."
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href="/platform/plans/rules" className={styles.secondary}>Billing rules</Link>
            <Link href="/platform/plans/pricing" className={styles.secondary}>Pricing model</Link>
          </div>
        }
      />
      <AddOnsManager initialModel={model} initialCatalog={catalog} tiers={rules.tiers} canEdit={platformCan(viewer, 'managePlans')} />
    </>
  );
}
