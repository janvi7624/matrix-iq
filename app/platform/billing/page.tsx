import { redirect } from 'next/navigation';
import { CreditCard as PageGlyph } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { billingSummary, listInvoices } from '@/lib/platform/billing';
import { listOrganizations } from '@/lib/platform/store';
import { listPlatformPlans } from '@/lib/platform/planStore';
import { istDate } from '@/lib/dailyReportTime';
import BillingView from '@/components/platform/BillingView';
import styles from '@/components/platform/platform.module.css';

function todayIst(): string {
  return istDate(new Date());
}

export default async function BillingPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const [invoices, orgs, plans] = await Promise.all([listInvoices(), listOrganizations(), listPlatformPlans()]);
  const price = new Map(plans.map((p) => [p.id, p.price_monthly]));
  const today = todayIst();
  return (
    <>
      <div className={styles.pageHeadMain}>
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
      <div>
        <h1 className={styles.title}>Billing & invoices</h1>
        <p className={styles.sub}>Invoice organizations, track what is outstanding and collected.</p>
      </div>
      </div>
      <BillingView
        invoices={invoices}
        orgs={orgs.map((o) => ({ id: o.id, name: o.name, plan: o.profile?.plan || '', planPrice: price.get(o.profile?.plan || '') ?? null }))}
        today={today}
        summary={billingSummary(invoices, today)}
        canManage={platformCan(viewer, 'manageBilling')}
      />
    </>
  );
}
