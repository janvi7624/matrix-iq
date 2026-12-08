import { redirect } from 'next/navigation';
import { Calculator } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { listPlatformPlans } from '@/lib/platform/planStore';
import { getMeasuredCostBasis, getPricingModel } from '@/lib/platform/pricing';
import PricingModelForm from '@/components/platform/PricingModelForm';
import { PageHeader } from '@/components/platform/ui';
import ApplyCostPricesButton from '@/components/platform/ApplyCostPricesButton';

export const dynamic = 'force-dynamic';

// Platform → Plans → Pricing model: what a plan costs us (by employees and
// features) and the margin on top. Plans, custom plans and add-ons are priced from it.
export default async function PricingModelPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const [record, measured, plans] = await Promise.all([getPricingModel(), getMeasuredCostBasis(), listPlatformPlans()]);
  return (
    <>
      <PageHeader
        back={{ href: '/platform/plans', label: 'Plans & pricing' }}
        icon={Calculator}
        title="Pricing model"
        description={`Price = max cost to serve + ${record.model.marginPct}% margin. The cost grows with the number of employees and features.`}
        actions={platformCan(viewer, 'managePlans') ? <ApplyCostPricesButton marginPct={record.model.marginPct} primary /> : null}
      />
      <PricingModelForm
        initial={record.model}
        measured={measured}
        canEdit={platformCan(viewer, 'managePlans')}
        plans={plans.map((p) => ({ id: p.id, name: p.name, includedUsers: p.included_users, modules: p.modules, priceMonthly: p.price_monthly }))}
      />
    </>
  );
}
