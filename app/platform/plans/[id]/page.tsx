import { notFound, redirect } from 'next/navigation';
import { Tags as PageGlyph } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { getPlatformPlan } from '@/lib/platform/planStore';
import PlanEditor from '@/components/platform/PlanEditor';
import { getPricingModel } from '@/lib/platform/pricing';
import styles from '@/components/platform/platform.module.css';

const str = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));

export default async function EditPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const { id } = await params;
  const plan = await getPlatformPlan(id);
  if (!plan) notFound();
  return (
    <>
      <div className={styles.pageHeadMain}>
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
        <div>
        <h1 className={styles.title}>{plan.name}</h1>
        </div>
      </div>
      <PlanEditor
        pricing={(await getPricingModel()).model}
        isNew={false}
        canEdit={platformCan(viewer, 'managePlans')}
        initial={{
          id: plan.id,
          name: plan.name,
          tagline: plan.tagline,
          priceMonthly: str(plan.price_monthly),
          priceYearly: str(plan.price_yearly),
          includedUsers: str(plan.included_users),
          extraUserPrice: str(plan.extra_user_price),
          modules: plan.modules,
          limits: Object.fromEntries(Object.entries(plan.limits).map(([k, v]) => [k, str(v)])),
          trialDays: String(plan.trial_days),
          isPublic: plan.is_public,
          isActive: plan.is_active,
          sort: String(plan.sort)
        }}
      />
    </>
  );
}
