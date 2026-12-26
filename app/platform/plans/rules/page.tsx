import { redirect } from 'next/navigation';
import { SlidersHorizontal } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { getPricingRules } from '@/lib/platform/pricing';
import { getGstSettings } from '@/lib/platform/billing';
import { effectiveGstRate } from '@/lib/platform/subscriptionStore';
import BillingRulesForm from '@/components/platform/BillingRulesForm';
import { PageHeader } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';

export const dynamic = 'force-dynamic';

// Platform → Plans → Billing rules: employee multipliers and the annual discount.
export default async function BillingRulesPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const [{ rules, updatedAt, updatedBy }, gst] = await Promise.all([getPricingRules(), getGstSettings()]);
  return (
    <>
      <PageHeader
        back={{ href: '/platform/plans', label: 'Plans & pricing' }}
        icon={SlidersHorizontal}
        title="Billing rules"
        description={`How add-on prices scale with team size and the discount for paying yearly.${updatedAt ? ` Last changed ${new Date(updatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}${updatedBy ? ` by ${updatedBy}` : ''}.` : ' Using the defaults.'}`}
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href="/platform/billing" className={styles.secondary}>GST settings</Link>
            <Link href="/platform/plans/history" className={styles.secondary}>Price history</Link>
          </div>
        }
      />
      <BillingRulesForm initial={rules} canEdit={platformCan(viewer, 'managePlans')} gstRate={effectiveGstRate(gst)} />
    </>
  );
}
