import { redirect } from 'next/navigation';
import { CreditCard as PageGlyph } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { getGstSettings, listInvoices, listPayments } from '@/lib/platform/billing';
import { billingOverview } from '@/lib/platform/invoiceRules';
import { listOrganizations } from '@/lib/platform/store';
import { istDate } from '@/lib/dailyReportTime';
import BillingView from '@/components/platform/BillingView';
import GstSettingsForm from '@/components/platform/GstSettingsForm';
import styles from '@/components/platform/platform.module.css';

export default async function BillingPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const canManage = platformCan(viewer, 'manageBilling');
  const [invoices, payments, orgs, gst] = await Promise.all([listInvoices(), listPayments(), listOrganizations(), getGstSettings()]);
  const today = istDate(new Date());
  return (
    <>
      <div className={styles.pageHeadMain}>
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
        <div>
          <h1 className={styles.title}>Billing & invoices</h1>
          <p className={styles.sub}>Subscription, add-on and customization invoices; offline payments (bank transfer, UPI, cheque) recorded, verified and receipted. A payment that doesn’t arrive never removes modules or data.</p>
        </div>
      </div>
      <BillingView
        invoices={invoices}
        pendingPayments={payments.filter((p) => p.status === 'pending')}
        orgs={orgs.filter((o) => o.status !== 'deleted').map((o) => ({ id: o.id, name: o.name, plan: o.profile?.plan || '' }))}
        today={today}
        summary={billingOverview(invoices, payments, today)}
        defaultGstRate={gst.defaultRate}
        gstRegistered={!!gst.sellerGstin}
        canManage={canManage}
      />
      {canManage && (
        <GstSettingsForm
          initial={{ sellerName: gst.sellerName, sellerGstin: gst.sellerGstin, sellerStateCode: gst.sellerStateCode, sellerAddress: gst.sellerAddress, sacCode: gst.sacCode, defaultRate: String(gst.defaultRate), paymentInstructions: gst.paymentInstructions }}
          updated={gst.updatedAt ? `${gst.updatedAt.slice(0, 10)} by ${gst.updatedBy}` : null}
        />
      )}
    </>
  );
}
