import { redirect } from 'next/navigation';
import { Calculator } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { listPlatformPlans } from '@/lib/platform/planStore';
import { getAddOns, getMeasuredCostBasis, getPricingModel } from '@/lib/platform/pricing';
import PricingModelForm from '@/components/platform/PricingModelForm';
import { PageHeader } from '@/components/platform/ui';

export const dynamic = 'force-dynamic';

// Platform → Plans → Pricing model: what a plan costs us (by employees and
// features) and the margin on top. Plans, custom plans and add-ons are priced from it.
export default async function PricingModelPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const [record, measured, plans, addOns] = await Promise.all([getPricingModel(), getMeasuredCostBasis(), listPlatformPlans(), getAddOns()]);
  return (
    <>
      <PageHeader
        back={{ href: '/platform/plans', label: 'Plans & pricing' }}
        icon={Calculator}
        title="Pricing model"
        description="What serving an organization costs us, and how your plan prices compare."
      />
      <PricingModelForm
        initial={record.model}
        measured={measured}
        canEdit={platformCan(viewer, 'managePlans')}
        plans={plans.map((p) => ({ id: p.id, name: p.name, includedUsers: p.included_users, modules: p.modules, priceMonthly: p.price_monthly, storageGb: p.limits.storageGb ?? null }))}
        featurePrices={addOns.items.filter((i) => i.kind === 'feature' && i.priced !== false && i.active).map((i) => ({ key: i.key, name: i.name, price: i.unitPrice }))}
      />
    </>
  );
}
