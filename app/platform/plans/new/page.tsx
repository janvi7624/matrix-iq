import { redirect } from 'next/navigation';
import { Tags as PageGlyph } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import PlanEditor from '@/components/platform/PlanEditor';
import { getPricingModel } from '@/lib/platform/pricing';
import styles from '@/components/platform/platform.module.css';

export default async function NewPlanPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  if (!platformCan(viewer, 'managePlans')) redirect('/platform/plans');
  return (
    <>
      <div className={styles.pageHeadMain}>
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
        <div>
        <h1 className={styles.title}>New plan</h1>
        </div>
      </div>
      <PlanEditor
        pricing={(await getPricingModel()).model}
        isNew
        canEdit
        initial={{ id: '', name: '', tagline: '', priceMonthly: '', priceYearly: '', includedUsers: '', extraUserPrice: '', modules: [], limits: {}, trialDays: '14', isPublic: true, isActive: true, sort: '10' }}
      />
    </>
  );
}
