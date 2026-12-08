import { redirect } from 'next/navigation';
import { PackagePlus } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { getAddOns } from '@/lib/platform/pricing';
import AddOnsManager from '@/components/platform/AddOnsManager';
import { PageHeader } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';

export const dynamic = 'force-dynamic';

// Platform → Plans → Add-ons: features and extras sold on top of a plan.
export default async function AddOnsPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const { model, catalog } = await getAddOns();
  return (
    <>
      <PageHeader
        back={{ href: '/platform/plans', label: 'Plans & pricing' }}
        icon={PackagePlus}
        title="Add-ons"
        description={`Sold on top of any plan. Price = max cost + ${model.marginPct}% margin unless you set one. Add them to an organization from its Plan & billing section.`}
        actions={<Link href="/platform/plans/pricing" className={styles.secondary}>Pricing model</Link>}
      />
      <AddOnsManager initialModel={model} initialCatalog={catalog} canEdit={platformCan(viewer, 'managePlans')} />
    </>
  );
}
