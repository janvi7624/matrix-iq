import { redirect } from 'next/navigation';
import { Building2 as PageGlyph } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { DEFAULT_TRIAL_DAYS } from '@/lib/platform/plans';
import { isUuid } from '@/lib/db';
import { loadModulePricingOrNull } from '@/lib/platform/modulePricingStore';
import { findQuoteRequest } from '@/lib/platform/quoteRequestStore';
import { platformBaseDomain } from '@/lib/tenant/hostSlug';
import NewOrganizationForm from '@/components/platform/NewOrganizationForm';
import styles from '@/components/platform/platform.module.css';

// ?request=… starts from a subscription request: its contact details and its
// selection, at the price the customer was shown.
export default async function NewOrganizationPage({ searchParams }: { searchParams: Promise<{ request?: string }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  if (!platformCan(viewer, 'manageOrganizations')) redirect('/platform/organizations');
  const { request: requestId } = await searchParams;
  const request = requestId && isUuid(requestId) ? await findQuoteRequest(requestId).catch(() => null) : null;
  const usable = request?.pricing && !request.organization_id && ['new', 'contacted', 'quoted'].includes(request.status) ? request : null;
  return (
    <>
      <div className={styles.pageHeadMain}>
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
      <div>
        <h1 className={styles.title}>Add organization</h1>
        <p className={styles.sub}>Creates the organization, sets up its default roles, departments and modules, and emails its first admin.</p>
      </div>
      </div>
      <NewOrganizationForm
        catalog={await loadModulePricingOrNull()}
        request={usable?.pricing ? { id: usable.id, bill: usable.pricing, company: usable.company, name: usable.name, email: usable.email, phone: usable.mobile } : null}
        defaultTrialDays={DEFAULT_TRIAL_DAYS}
        baseDomain={platformBaseDomain()}
      />
    </>
  );
}
